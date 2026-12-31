# MCP tool server

The optional Model Context Protocol (MCP) server exposes Open Second Brain's
operations as tools that any MCP client can route through its tool
registry. Every supported host gets the same tools; only the wiring differs
([`install.md`](../install.md#supported-clients)).

The server is **optional**: the `o2b` CLI remains the supported baseline. Nothing
in Open Second Brain depends on the MCP server being running.

## Protocol

- Transport: stdio (JSON-RPC 2.0, newline-delimited) by default; optional
  Streamable HTTP on the same JSON-RPC core with per-request API-key auth.
- Protocol version: `2025-06-18`.
- Capabilities advertised: `tools` and `resources` (see "Resources"
  below). No `prompts` or `sampling`.
- Standard MCP lifecycle: `initialize`, `notifications/initialized`,
  `tools/list`, `tools/call`, optional `ping`.
- Request ordering (stdio, since v1.96.0): read-classified calls run
  concurrently, up to four in flight — a constant, not a knob, backpressured
  at the cap so the bound holds by construction — while write-classified
  calls (every tool that CAN mutate vault state — the registry's `kind`
  classification is write-mode-dominant) run one at a time and never beside a
  read. The overlap pays only across awaited I/O: a read handler whose work
  runs synchronously between awaits (the SQLite, filesystem and scoring
  reads) finishes no sooner than serialized dispatch, so pipelining does not
  shrink a batch's total time, and its responses shift toward the end of the
  batch — the first response can arrive later than arrival-order delivery
  would. Write-classified tools, including `brain_search` (write-classified
  by the write-mode-dominant rule), still run one at a time. Responses may
  therefore arrive out of arrival order, which is legal JSON-RPC: correlate
  by response `id`, and progress by `progressToken`. Each request's own
  notifications all precede its response, and every frame stays
  newline-terminated. On EOF the server still waits for every dispatched
  request before the process exits. A signal drain instead stops at a request
  boundary and waits only up to its deadline (10 000 ms, `O2B_MCP_DRAIN_MS`;
  see "Shutdown and draining" below): a request still open when the deadline
  expires is named on stderr, and a line read but parked behind the
  concurrency cap when the drain started is left unanswered.

### Argument contract (since v1.46.0)

Every advertised tool declares `additionalProperties: false`, and since
v1.46.0 the server enforces it. A `tools/call` carrying an argument the
tool does not declare is refused with `-32602` (invalid params) naming
every undeclared argument, with a did-you-mean where a declared name is
close enough by edit distance:

```
brain_search: unknown argument 'quiery' (did you mean 'query'?). Send:
brain_search {"query":"<string>"}
```

The message ends with a call to send. It is built from the tool's schema
and from the names of the refused call: a name the tool knows stays, a
mistyped one takes the suggested name, and a missing required one is
added. Every value is a placeholder of its type, such as `"<string>"`,
`"<true|false>"`, `1` or `"positive|negative"`; no value of the refused call
is repeated there, so a flag you had switched off has to be set again.
When such a call would be empty, the message lists the names the tool
accepts instead (`Arguments: ...`). The same sentence follows the refusal
of a missing required argument, of a wrong type and of a value outside its
list, each for the arguments themselves and not for the items of a list or
the fields of an object. It promises what the schema declares: a tool that needs more in one
of its operations says so itself.

An argument with no near match is told so rather than pointed at an
unrelated parameter: `unknown argument 'wombat' (no close match)`.

The error carries structured `data` for machine callers: `tool`,
`unknown_arguments` (each `{name, suggestion?}`) and `declared_arguments`.
Before this, a mistyped argument was ignored and the call returned a
normal success envelope computed from defaults.

The gate is top-level only. Nested object properties that declare their
own `additionalProperties: false` are not enforced; an unknown key inside
`usage` or inside an `operations` entry still reaches the handler.

Every advertised parameter also carries a description, enforced in CI by
the schema-completeness audit in `src/mcp/registry-guard.ts`. Output
schemas are out of scope for that audit - their vocabulary declares
union-typed fields with no `type` on purpose, and responses are validated
against them at request time instead.

### Marks on every tool

Every tool of `tools/list` carries `annotations`, the hints the protocol
defines for a host that decides which calls need a question first:

- `readOnlyHint` is `true` exactly for a read-classified tool. It changes
  no content of the brain. The product's own records of a call, its daily
  upkeep, and a record the caller asks for (`telemetry`, `receipt`) are not
  counted.
- `destructiveHint` stands on every write-classified tool. It is `true` when
  one of the tool's operations can delete or replace content that is not
  kept readable, and `false` when the tool only adds. `brain_note` and
  `brain_search` only add; `brain_delete_by_source` deletes.
- `openWorldHint` is `true` for a tool that can start a program outside the
  product, such as the agent of a dream, `git` or a command you declared. An
  embedding endpoint you configured does not count.

A tool has one mark for all its operations, by the strongest one, so a host
may ask before a harmless call of a tool that can also delete. The marks are
the same for every caller and give no right: what a token, a profile or a
frozen vault refuses, it refuses as before.

### Vault-relative paths are forward-slash on every host

A vault-relative path a tool returns (`path`, `signal_path`, `page`,
`log_path`, ...) is spelled with `/` on every operating system, including
a server running natively on Windows: `Brain/inbox/sig-x.md`, never
`Brain\inbox\sig-x.md`. The path names a note inside the vault, not a
file on the host, so it takes the vault's own Obsidian-style form. That
keeps the answer portable: an agent can feed it straight back into a tool,
match it against a wikilink, and compare it with the answer another device
sharing the same vault gives, whatever OS each device runs.

A path outside the vault is returned unchanged in its host form to a
caller at local reach (stdio, the CLI, a loopback HTTP bind). A caller at
remote reach never receives an absolute path of the host: a path in the
brain store is named `store:<partition>/<path>` (for example
`store:shared/streams/events/...`), a path in this machine's device-local
state is named `local:<path>` (snapshots, artifacts, attestation files and
other machine state of a store-only machine), and any other host path is
`<device-path>`. The `store` block of `second_brain_status` follows the
same rule for the store root, its partitions and the device state
directory. The server applies the rule to every tool result on its way
out, and to resource bodies and refusals, so a field whose value is a
host path (`absolute_path`, `absolute_log_path`, `config_path`, the state
surface list of `vault_health`) and a path a longer message mentions (a
check message, a warning, error prose) are named the same way at remote
reach: a path in the vault becomes vault-relative, the vault root itself
`<vault>`. Only this machine's own roots are matched (home, vault, store,
device state, temp and config folders), each as a whole path segment, so
text that only looks like a path, such as another user's home quoted in a
note, is left as written. `expose_host_paths: true` keeps every path raw.

### Running with no vault

A server started with no vault configured keeps the memory contract on
the brain store alone. `brain_feedback`, `brain_apply_evidence`,
`brain_note`, `brain_pinned_context`, `brain_context`, `brain_search`,
`brain_query`, `brain_changes`, `brain_dream`, `brain_doctor`,
`brain_settings` and `second_brain_status` answer from store records: a written record is named
`store:<id>` (a pinned note `store:<partition>/pinned/<project>`), the search
index is keyed by the store id, the dream pass runs over the store's folds
with no pre-run snapshot, and the doctor runs its store-side checks. A
second machine sharing the store finds the same records once its own index
catches up. A tool that works on notes, and the vault-file modes of these
tools (a doctor repair, a single dream step, the staged dream lifecycle, a
cross-vault search), refuse with `vault_required`. At remote reach the
stored text these tools hand out (the digest, a memory page) is
fenced as usual; with no vault page to probe, only a memory page the
store rebuilds can name its provenance, and every other body gets the
fence for unknown provenance.

A machine switched to the brain store whose configured vault folder
cannot be examined (its permissions, an I/O error) or is gone (an
unmounted disk) is served the same way, call by call: the tools above
answer from the store, and a tool that needs the vault refuses with
`vault_unreadable` instead of `vault_required`. The server looks at the
vault on every call, so it answers normally once the folder is back. The
operator's rules live in the vault, so `brain_context` reports them as
unread on such a machine - an `UNAVAILABLE:` notice for the standing and
the scoped rules, naming the reason - instead of reporting no rules,
which reads as "the operator wrote none". The rules are not read from
the store: the store holds the operator's memories, not their rules.
A result past a tool's preview budget is parked where a server with no
vault parks it (this machine's device-local state) and fetched back from
there with `brain_artifact_get`, so a long search answer never reads the
vault to park itself. The command line and the hooks take the same
decision (`docs/brain-store.md`, "A vault the process cannot examine").

A machine that has not switched is not served that way in every case, and
its two cases are not the same answer, because the store-only predicate
reads the `Brain/` folder, not the vault:

- **The vault folder is gone.** No legacy tree is left behind, so the
  machine is store-only (`no-legacy-tree`): the store-backed tools above
  answer from the store, and a tool that needs the vault refuses with
  `vault_unreadable` - the same answer a switched machine gives for the
  same reason, because there is nothing in the folder to read. A note
  write is such a tool. `brain_create_note`, `brain_update_note`,
  `brain_append_note` and the note operations of `brain_write_batch`
  refuse and write nothing, and the folder that is gone is never
  recreated: a write never materialises a vault, so an unmounted disk
  stays unmounted and visible instead of being replaced by an empty tree
  that hides the real vault.
  The machine is told what is wrong before it is told what to do. The
  session context (`brain_context`) leads with an `UNAVAILABLE:` notice
  naming the missing folder - it may be on a disk that is not mounted -
  and keeps `present: false`; every refusal names the missing folder
  before any advice to initialise a new brain, and the advice stays,
  second; and `brain_doctor` reports the missing folder ahead of the
  "brain root absent" entry, whose `o2b brain init` advice stays behind
  the new `o2b status` exit. A machine with no vault configured is not
  in this case, and keeps today's guidance word for word.
- **The vault folder cannot be examined.** The machine cannot tell
  whether it holds a legacy tree (`undetermined`), so the tools that ask
  refuse with `vault_unreadable`, and nothing is read from or written to
  the store or the vault.

The read-only vault tools answer by their own checks, not by the write
guard. `second_brain_status` is the diagnostic that reports a condition
instead of refusing it: with the folder gone it answers with `vault_exists:
false` and the store block, and where the look at the vault directory
itself is what failed it answers with the reason in `vault_exists` and
the degraded vault, brain and search blocks. Where the folder is there
but its contents cannot be walked, it refuses like the other tools.

### Progress notifications

A client asks for liveness on a long call by putting a token on the
request, `params._meta.progressToken`. Per the specification the token is
a string or an integer; anything else — a boolean, `null`, an object, a
fractional number — is refused with `-32602` naming what arrived, rather
than coerced into a value the client could not match back to its request.
A request with no `_meta`, or a `_meta` carrying other members but no
`progressToken`, asks for nothing and is answered exactly as before.

**What each transport does with the token:**

| Transport | With a token | With no token |
|---|---|---|
| stdio | Emits `notifications/progress` frames as the operation runs, all of them ahead of that request's response frame (two concurrent calls may interleave each other's frames; correlate by the frame's own `progressToken`) | No notification frames at all |
| HTTP | Answers the call normally and carries a typed refusal on `result._meta` | No `_meta` on the result |

stdio owns a duplex newline-delimited stream, so it can write a frame
nobody asked for. Each frame carries the spec's own `progressToken`,
`progress` and (when the operation knows a denominator) `total`, so a
client that knows nothing about Open Second Brain still renders a bar.
The typed event travels beside them under
`params._meta["open-second-brain/progress"]`: `schema`, `operation`,
`kind`, `stage`, `completed`, optional `total` and `reason`. `stage` is
an identifier from the emitting operation's own vocabulary, never a
sentence — the sentence is rendered at the edge.

The HTTP transport answers one request with one response and closes it
(see "Run from the CLI" below), so it cannot carry a notification at all.
Accepting the token and silently dropping the events would advertise
liveness support that does not exist, so the response carries a refusal
instead:

```json
{
  "result": {
    "content": [ ... ],
    "structuredContent": { ... },
    "isError": false,
    "_meta": {
      "open-second-brain/progress": {
        "schema": "o2b.progress.v1",
        "kind": "refused",
        "reason": "transport-single-response",
        "progressToken": "tok-42"
      }
    }
  }
}
```

It rides on `_meta` — MCP's reserved place for implementation metadata,
and the reciprocal of where the request carried the token — because the
two alternatives corrupt a payload a caller parses: `structuredContent`
is validated against the tool's `outputSchema`, and `content[0].text` is
that same payload rendered. The refusal is visible to a client that asked
for progress and entirely absent for one that did not.

**Which tools report.** The MCP surface that can genuinely run for
minutes is `brain_dream`, `brain_bridges`, `brain_clusters` and
`brain_maintenance`. Index management verbs (`index`, `reindex`,
`check`) are deliberately not exposed over MCP, so they are not on this
list. `brain_maintenance` is a dispatcher over the lane's built-in
tasks and forwards the sink to each task, so its events name the
task that emitted them (`dream`, `reindex`, `bridges`, `clusters`,
`relink`) rather
than the lane. Two more reach a consolidation pass without carrying its
name and report on the same terms: `brain_brief` with `view: "operator"`,
whose operator summary runs a dry-run pass, and
`brain_review_candidates`, whose projection is that same dry run
reshaped. A single-step `brain_dream` call reports too, under the stage
that names the step rather than the five stages of a full pass — the
step owns the stream, because on that path it IS the run.

**Which tools are bounded.** Every call that reaches one of those long
operations runs under a cooperative deadline resolved from
`safeguard_timeout_<operation>_seconds`, then `safeguard_timeout_seconds`,
then the built-in default. Bounded and observed are now the same
population with no exception: the `step` row below was the one that read
**none**, because the two step functions took no guard and dropped the
sink, and a single step over a large tree therefore held the server for
its whole duration with nothing to show for it. Both halves are wired.
That sentence is not left to prose — `tests/mcp/long-running-tools.test.ts`
reads the rows out of this table, fails on any row whose deadline or
`reports` cell reads `none`, and fails on a row naming a tool it does not
itself drive through both halves. The `**none**` row went stale for a
release because nothing checked it; its replacement is checked.

| tool | long operation it reaches | deadline | reports |
| --- | --- | --- | --- |
| `brain_dream` (`run`) | `dream`, twice when `expect`/`strict` asks for a guard preview | `dream` — one budget for the whole call, preview included | yes |
| `brain_dream` (`stage`/`validate`/`apply`) | `dream`, through the staged bundle | `dream` | yes |
| `brain_dream` (`step`) | one step (`scan` or `heal-enrich`), not a pass | `dream` — a step is part of a dream pass, so it draws on that budget. Checked per file and per directory in `scan`, and per page in each of `heal-enrich`'s two loops, plus around the two phases that cross no boundary of their own — the vault listing (checkpoint after it only) and the one-shot title/alias phrase build (before and after). So it stops within one page **plus** whichever of those two is running, not within one page flat | yes, under the step's own stage (`scan` / `heal-enrich`) |
| `brain_bridges` (`discover`) | `bridges` | `bridges` | yes |
| `brain_clusters` (`run`) | `clusters` | `clusters` | yes |
| `brain_maintenance` (`run`) | the five built-ins plus declared custom tasks (since v1.65.0), sequentially; since v1.64.0 the reindex task stays keyword-only unless config `maintenance_embeddings` is `true`; then it requests the embedding phase when the resolved semantic config can reach a provider, announcing the predicted spend and receipting the completed pass (additive `spend` block: `banner` estimate, `receipt` with model, tokens, `estimated_usd` and whether `force_cost` overrode a refusing gate); since v1.89.0 the relink task previews the anchor additions it would make and rewrites the stored signal pages only under `relink_apply`, its per-source report riding the result as an additive `relink` block either way | one fresh guard per task; a tripped task is a `timed_out` row, not an aborted call | yes, in its tasks' voices |
| `brain_brief` (`view: "operator"`) | `dream`, dry run | `dream` | yes |
| `brain_review_candidates` | `dream`, dry run | `dream` | yes |

The deadline is cooperative, not preemptive: `dream()` and the graph
sweeps are synchronous, so nothing can interrupt them from outside — past
the deadline the operation's next checkpoint throws, at a boundary where
writes are already atomic. Setting `safeguard_timeout_dream_seconds: 0`
disables the deadline for every row above whose budget is `dream`.

Cooperative also means the guarantee is "stops at the next boundary", and
a phase that crosses no boundary is therefore not interruptible however
long the budget has been gone. Two such phases exist and both are in
`heal-enrich`. They are NOT bracketed alike, and the difference is worth
stating rather than rounding to "both sides":

- the **vault listing**, which walks every page and parses its frontmatter
  in one call, is the first thing the step does. Its only checkpoint is the
  one immediately AFTER it — there is nothing before it to check — so a
  budget that has already elapsed still pays for the listing once.
- the **phrase build**, which sorts and regex-escapes the whole title/alias
  set in one, is bracketed on both sides: the checkpoint immediately before
  it means an elapsed budget refuses to pay for it, and the first page of
  the rewrite loop honours it again on the far side.

Either way a call that has already entered one of them runs it to the end.
`src/core/upkeep/heal-run.ts` names the same two and the same asymmetry.

### Tool errors (since v1.66.0)

Every failed call now carries a stable, machine-readable code, so a
client can branch on the failure without matching English prose. The
prose itself is unchanged: every error message and every error text
block reads byte for byte as it did before, and a successful result
never gains the envelope. The one message that changed is the HTTP
transport's answer to a throw that escapes its dispatch: it used to be
the raw error message, and it is now `internal error: <message>` with the
message redacted for the bind's reach, the same answer the dispatcher
gives an internal error.

A failure reaches the client on one of two channels, and the code rides
in a different place on each:

| Channel | When | Where the code is |
| --- | --- | --- |
| JSON-RPC error | the request was refused before or around the tool: an unknown method, invalid params, an undeclared argument, a refusal the tool raises as a protocol error, a transport parse error | `error.data.code` |
| tool error result | the tool ran and failed: `isError: true` with one text block | `result._meta["open-second-brain/error"].code` |

On the JSON-RPC channel every error response carries `error.data.code`.
A code the refusing site chose (`vault_frozen`, `budget_exceeded`,
`unknown_argument`, a search error code) wins. Otherwise the server fills
in the default for the numeric JSON-RPC code: `parse_error` (-32700),
`invalid_request` (-32600), `method_not_found` (-32601), `invalid_params`
(-32602), `internal_error` (-32603). Existing `data` members such as
`tool`, `unknown_arguments` or `errors` are kept as they were, with
`code` added after them. A refusing site's code is itself a registry
member; the server checks it, still sends an unregistered one as it is,
and names it on stderr, JSON-quoted and capped at 120 characters
(`warning: unregistered error code on the wire: "<code>"`).
A `code` member that is not a string is replaced by the default, and
`data` is always an object, never an array.

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "error": {
    "code": -32602,
    "message": "brain_search: unknown argument 'quiery' (did you mean 'query'?). ...",
    "data": {
      "tool": "brain_search",
      "unknown_arguments": [{ "name": "quiery", "suggestion": "query" }],
      "declared_arguments": ["query", "..."],
      "code": "unknown_argument"
    }
  }
}
```

On the tool-result channel the code rides on `_meta` under a namespaced
key, with a schema tag like the progress envelope's:

```json
{
  "result": {
    "content": [{ "type": "text", "text": "<the error message, unchanged>" }],
    "isError": true,
    "_meta": {
      "open-second-brain/error": {
        "schema": "o2b.error.v1",
        "code": "safeguard_timeout"
      }
    }
  }
}
```

It is not placed in `structuredContent`: a strict client validates
`structuredContent` against the tool's `outputSchema` even on an error
result, and an error object there would fail that check. When the same
call also carries a progress refusal, both keys sit side by side on the
one `_meta` object. A call refused on the JSON-RPC channel carries its
progress refusal in `error.data`, under the same
`open-second-brain/progress` key, beside `code`.

**The code list is closed.** Every code the server can send is a member
of one registry, so a client can treat an unknown value as a newer
server rather than as a malformed reply. It is the union of these
generic tokens:

| Code | Meaning |
| --- | --- |
| `parse_error`, `invalid_request`, `method_not_found`, `invalid_params`, `internal_error` | the default for each JSON-RPC error code, used when nothing more precise applies |
| `safeguard_timeout` | the operation outlived its cooperative deadline (see "Which tools are bounded" above) |
| `safeguard_aborted` | the operation's abort signal fired and it stopped at a checkpoint |
| `output_contract_failed` | the tool produced a payload that does not satisfy its own `outputSchema` |
| `config_unreadable` | the configuration file could not be read |
| `skill_not_found`, `skill_invalid_path`, `unknown_skill` | a skill tool could not resolve the named skill, refused its path, or does not know it |
| `unknown_operation` | a tool that dispatches on an `operation`, `op` or `action` argument (or a `brain_write_batch` operation's `op`) was asked for one it does not have; every operation-dispatching tool shares this code, except that a `brain_memory_bridge` host write keeps its pinned `invalid_action` |
| `no_project`, `ambiguous_project`, `not_on_store` | a write of `brain_pinned_context` was refused: the caller's folder belongs to no project or is not known, the project's remote is no certain address, or the machine does not keep its brain in the store yet; nothing was written |
| `incomplete_read` | an append or a replace of `brain_pinned_context` was refused: a record of the store that may belong to the note cannot be read on this machine now, so a newer text could be dropped; nothing was written: wait and try again, and give a whole text with a write only for a note that is to replace the old one; a note the owner pinned in the part not read stays in force over an agent's |
| `expiry_out_of_range` | `expires_in_days` of `brain_pinned_context` is no whole number from 1 to 90 |
| `invalid_status` | `brain_trigger` was given a status outside its vocabulary |
| `trigger_transition_refused` | a trigger transition was refused; an absent trigger and one the caller may not see answer with the same code and the same message |
| `write_session_unknown`, `write_session_terminal`, `session_id_required` | a write-session call named no session, an unknown one, or one that has already ended |
| `unknown_argument` | the call carried an argument the tool does not declare (see "Argument contract" above) |
| `brain_artifact_unparseable` | a Brain artifact file (a preference or a retired rule, for example) could not be parsed |
| `argument_forbidden` | `brain_scaffold_stub` was given an argument that belongs to its other action |
| `quote_unverified` | `brain_distill_source` with `strict_quotes: true` refused the write because a quoted span in a claim did not verify against its source (see "Source distillation" below) |
| `source_read_short` | `brain_ingest_source` was given a `lines_read` below the length of the file; the message names both numbers, and nothing was stored (see "How much of a source was read" below) |
| `source_not_countable` | `brain_ingest_source` was given a `lines_read` for a source without lines to count: an address, a path that is not taken for a file of the vault (such as `notes.txt` at its top, see "Source ingest" below), a file that is not there or that the caller may not read, a file that is no text, or one larger than 8 MiB |
| `store_write_failed` | a write on a machine that writes the brain store only did not land; the payload (`_meta` on a tool result, `error.data` on a JSON-RPC error) also carries `reason` (`no-store`, `no-device`, `root-inside-vault`, `partition-unavailable`, `shared-only`, `store-identity` or `store-error`) and `remedy`, one sentence naming the fix |
| `vault_unreadable` | the machine cannot tell whether the vault holds a legacy `Brain/` tree, because the vault cannot be examined (its permissions, an I/O error), so the tool neither read nor wrote anything rather than answer from a guessed layout. The server starts on such a vault, answers `initialize` and `tools/list`, and each call reads the vault again, so it answers normally once the vault can be read. On a machine switched to the brain store the brain is in the store: while its vault folder cannot be examined or is gone, each call is served as on a server with no vault (see "Running with no vault"), and only a tool that needs the vault refuses, as a JSON-RPC error with this code in `error.data`, without writing anything or recreating the folder |

plus every member of the vocabularies the core already defines, passed
through unchanged:

- search errors (`SEARCH_ERROR_CODES`, for example `INDEX_MISSING`,
  `EMBEDDING_QUOTA_EXHAUSTED`); the bracketed `[CODE]` suffix some search
  messages already carried stays in the text;
- response-shape and semantic response violations
  (`SHAPE_VIOLATION_CODES`, `SEMANTIC_VIOLATION_CODES`);
- the frozen-vault refusal `vault_frozen`, the store-migration refusal
  `migration_in_progress`, the write-binding refusal
  `write-binding-refused`, the reach refusal `caller-supplied-reach`, and
  the owner-scope refusals `foreign-owner` and `unresolved-identity`;
- the refusal of a writing call of a token that may only read,
  `token_read_only`, with the `tool` and, where the call names one, the
  `operation` in `data` (see [Limited tokens](#limited-tokens));
- the same refusal of a server that was started to read only,
  `server_read_only`, with the same data (see [A server that only
  reads](#a-server-that-only-reads));
- the refusal of a note whose head holds a misspelled `visibility` key,
  `misspelled_visibility_key`; the message names the key and the word that was
  meant (see "A misspelled `visibility` key" in
  [`cli-reference.md`](cli-reference.md));
- the vault adapter's refusals: `vault_required` (a note feature called
  on a machine with no vault) and `vault_binding_mismatch` (a note write
  to a vault that is not the one bound to this machine's brain store; the
  message names no other vault's path);
- the permissions-document write refusals (since 1.79.0): `write-refused`
  (a document rule denied the write) and
  `force-confirmed-requires-allow` (`force_confirmed` skipped the dream
  trial window while the caller's document `write` verdict is not
  `allow`); both resolve `next_command: "o2b brain permissions show"`,
  the same re-derive loop the `permissions-unreadable` doctor finding
  uses. The owner-write gate refuses with `owner_write_refused` (below)
  and names the fix in its message: name the caller's own resolved
  identity, or write without an explicit owner;
- the staged-target conflict `pending-stage-conflict` (since 1.79.0): a
  write retried while its first run is still staged, answered with the
  queue entry holding the target (`existing_id`) and the `target` itself,
  so a caller applies or rejects that entry instead of retrying into the
  same wall;
- the codes of write batches (`budget_exceeded`, `invalid_action`,
  `invalid_target`, ..., and since 1.79.0 the frontmatter
  `owner_write_refused` guard), note creation (which carries the same
  `owner_write_refused` guard), note lifecycle, note revert,
  stub scaffolding, note title resolution, note templates, pinned
  context, exact state, host memory writes, the count guard
  (`count_guard`), and the shared `config_invalid` and
  `preference_not_found`;
- the `brain_topic` refusals: `topic_invalid` (an action the tool
  refuses, an assign of a record no topic can hold among them, and a
  topic record that fails its shape check), `topic_unknown-topic` (a
  write that names no topic the caller can see) and `topic_unreadable`
  (the topic records could not be read in full, so the write was not
  checked); a `brain_topic` write the brain store refuses answers
  `store_write_failed`, as every other writer;
- the `brain_expire` refusals, sent under their error class names:
  `ExpirationValueError` (the date is not one the server can compare),
  `ExpirationTargetNotFoundError` (no signal or preference has that id)
  and `InvalidExpirationTargetError` (the id has no addressable shape, or its page cannot be changed safely; the message says which).

The canonical list is `TOOL_ERROR_CODES` in `src/mcp/tool-error-codes.ts`.

**Casing follows the vocabulary.** New tokens are lower snake_case. A
code that was already on the wire keeps its spelling: search codes stay
UPPER_SNAKE, the write-binding, reach, owner-scope and permissions-document
write refusals stay
kebab-case, and the `brain_expire` refusals keep their class names. Nothing was
renamed, so a client that already matched `vault_frozen` or
`budget_exceeded` keeps working.

**No blank code and no guess.** The server classifies a failure by its
error class, never by reading an arbitrary `.code` property, so an
operating-system code such as `ENOENT` never leaks onto the wire. A
failure the registry does not recognise is reported as `internal_error`
and the server writes one stderr line naming the error class (never its
message):

```text
warning: unclassified tool error mapped to internal_error: <error name>
```

Codes are fixed tokens; none is ever built from a path, a note name or
a query.

The Hermes bridge surfaces the JSON-RPC channel's code as `BridgeError.code`
(the string `error.data.code`, or `None` for a transport failure and for a
response whose code is missing or not a string), so a Hermes caller
branches on the token without parsing the rendered message; `str(err)` is
unchanged.

## Tool Highlights

The full server currently advertises 132 tools; the 18 deprecated predecessor
names were removed in 1.0.0 and now answer a precise INVALID_PARAMS tombstone
(see "Consolidated views and deprecated aliases" below). The table highlights
the operator-facing core,
schema, agent-source, health, and recovery tools; the full surface
also includes Brain writer, review, query, temporal, link-graph, and search
tools. In Claude Code, the full schema can push MCP definitions beyond 10% of
the context window, causing `MCPSearch` tool-search deferral; use the writer
split below for the always-loaded writer subset, or the runtime capability
flags for a narrower per-process full server.

| Tool                        | Purpose                                                                                                                                        | Required arguments                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `second_brain_capabilities` | Report the tools available to this MCP process and the withheld-tool reasons after runtime capability filtering.                               | —                                              |
| `second_brain_status`       | Report config and vault status, with secrets redacted, and where the brain store is (the `store` block, see below).                                                                                         | —                                              |
| `second_brain_query`        | List vault pages with an optional case-insensitive title substring.                                                                            | —                                              |
| `second_brain_wiring`       | Report what this install is wired into. `view=projects` lists every registered project link with its pointer state and whether the vault it names still exists; `view=hosts` verifies every registered install target through the same `verify()` call `o2b install --check` makes. See "Installation wiring" below for the path policy and the probe cost. | `view` |
| `vault_health`              | Run vault, config, and plugin manifest health checks. Since v1.50.0 the response also carries `state_surfaces`: the same inventory `o2b state status` renders (every declared in-vault state surface with its resolved path, tier, reachability verdict and the configuration layer that placed it), as a sibling FIELD rather than a contribution to `ok` — an absent surface is normal on a young vault and an unchecked one carries its own reason. An unreadable machine config resolves to no overrides here rather than failing the report; the `checks` array already names that fault. | —                                              |
| `brain_health`              | Run semantic Brain Health checks and return the health verdict/domains.                                                                        | —                                              |
| `brain_mcp_landscape`       | List the MCP servers configured across the vault: name, source config file, packages, and required env-var names. Env values never read.       | —                                              |
| `brain_codegraph_report`    | Read-only codegraph partner report: in-scope code project, index state (`no_project`/`absent`/`not_indexed`/`indexed` with counts/`error`), and structural `Cargo.toml` workspace members. When indexed, attaches a non-blocking `index.health` graph-health gate (`empty-graph`, `collapsed-edges`, `dangling-references`, `self-loops`, `cache-root-mismatch`) surfaced before labeling/import/recall trust the graph. Never installs, extracts, or mutates; non-Rust projects report `cargo_workspace: null` with a reason. | —                                              |
| `brain_agent_query`         | Read-only source-agent retrieval over Brain provenance. Filters by agents, topic, free-text query, contribution kind, and limit.               | —                                              |
| `brain_agent_diff`          | Read-only comparison between source agents using browse/search/diff/map modes over the same provenance foundation.                             | —                                              |
| `brain_writes`              | Read-only listing of recorded note writes (create / update / append / revert), newest first, with the agent, the device the log shard names, the target path and the content digest on each side. Filters by agent, device, path, op and time window. `action: plan_revert` returns the sealed plan for undoing a selection of those writes - one entry per target with its action, refusal reason and both digests - and never applies it; applying is CLI-only. | — |
| `brain_write_destinations`  | Read-only fold of the write ledger into one row per vault-relative destination that the recorded `note-write` and committed write-session events name: per-kind counts, the contributing agents and devices, the newest touch, and a `kinds` field saying which kinds the rows cover (the derived write sites emit neither, so a destination missing here may still have been written). Filters `agent`, `device`, `path` and `since` / `until` (default the last seven days); `limit` and the shared offset `cursor` page it, beside `total_matched`. CLI: `o2b brain writes destinations`. | — |
| `brain_audit`               | Read-only per-preference mutation trail (create / promote / update / retire / merge) with agent, reason, revision + content-hash before/after. | `pref_id`                                      |
| `brain_secrets`             | Secret custody, the agent's part: `list` returns the metadata of the stored secrets, never a value, with `confirmed` for whether this machine has confirmed what the secret may start; `run` (`name`, `command`, optional `agent`) runs a command the allowlist of the secret matches, with the value in its variable, and returns the redacted output. `run` answers at local reach only, else `brain_secrets: run executes at local reach only`, and a secret that is not confirmed here is refused with the owner's call `o2b brain secret confirm <name>`, with `--vault` where the configuration of the account names another vault. Storing, confirming and removing are CLI-only. | `operation` |
| `brain_attestations`        | Read-only attestation evidence (since v1.97.0) — the `brain_secrets` split applied to signatures: `list` returns the vault's Ed25519-signed store attestations newest first (id, created-at, signing device, store digest, record path) and `verify` re-measures the store against the newest one (per-shard intact/appended/diverged/missing, the signature, the store-digest comparison). Report-only evidence about store state; it carries no note content, so it answers identically at every reach. Key generation and signing are operator CLI verbs (`o2b brain attest keygen \| sign`) with no tool surface — an agent that could mint a signing key would attest nothing an operator vouches for. | `operation`                                    |
| `brain_skill_rewrite_status` | Read-only rewrite-lane status (agent-presence, t_635e3e72): one skill's frozen benchmark receipt and whether its task set still verifies, the completed gate rounds' verdicts and rates, and the slug of any staged rewrite awaiting a human accept. Ids and rates only — no task text, no transcript text — and MCP never accepts or scores regardless: staging and grading stay CLI-only (`o2b brain skill-proposals rewrite-plan \| rewrite-score`). An unknown skill answers as a named empty status, not an error. | `skill_name`                                   |
| `brain_procedural_graph`    | Rebuild or read the procedural graph and its prospective hint projection. `operation: "rebuild"` derives the graph nodes (procedures, skills, runbooks, skill proposals, entities), their edges (derived from a proposal, trigger, tag and mention matches) and the hint cues per node, and returns the node, edge and hint counts with their `generated_at`; `"show"` returns the graph and `"hints"` the hint projection, each refused with INVALID_PARAMS until a rebuild has written it. CLI: `o2b brain procedural-graph rebuild\|show\|hints`. | `operation` |
| `brain_recurrence`          | Recurrence and support diagnostics per content hash. `operation: "list"` and `"show"` (`content_hash`) read the folded entries: the support count, the recurrence count (the number of scopes that support it) and a commitment of `exploring`, `leaning`, `decided` or `locked`, reached at 3, 5 and 8 supports by default; `"learn"` and `"forget"` add or remove one source's support in a scope (`content_hash`, `scope`, `source_id`), and `"purge_source"` drops every support one `source_id` gave. CLI: `o2b brain recurrence`. | `operation` |
| `brain_brief`               | Brain summary for any window: `view: morning \| daily \| weekly \| monthly \| operator \| digest \| today`. `view=today` embeds the operator dashboard: obligations sorted due-today and overdue first, one-off pledges, open loops, merged recent activity, totals. `view=digest` also snapshots its report under `Brain/reports/` for the run-over-run delta when report snapshots are enabled (skipped below local reach and under an enforced owner scope). | `view`                                         |
| `brain_analytics`           | Brain analytics for any lens: `view: timeline \| attention_flows \| belief_evolution \| concept_synthesis \| dedup`. `view=attention_flows` seeds its default flow recipe when the vault lacks one; `view=dedup` summarises the persisted exact-hash ingest dedup records into a trend plus a per-source re-ingest ranking; every count is an exact sha-256 drop, never a semantic figure (the semantic detectors nominate merge candidates and never drop). | `view`                                         |
| `brain_search`              | Vault search with optional structured query lanes, explicit focus hints, time ranges, evidence-pack diagnostics, a selectable recall `profile` (`fast \| balanced \| thorough`), an FTS `match_mode` (`all` \| `any`), a pushed `kind` filter (`page` \| `section`) plus SQL pushdown for the promoted `properties` keys (since v1.80.0), and since v1.82.0 an opt-in iterative recall loop (`iterative`, `iterative_token`, `iterative_payload`) whose surviving coverage gaps pause with a plan the caller answers. Write-classified: it persists activation access events by default and the opt-in reinforce, recall-telemetry and query-demand ledgers under `Brain/search/` - ranking state later searches read back. | `query`                                        |
| `brain_search_fields`        | Read-only listings over the notes, never over store records. `list: "properties"` gives the frontmatter keys `brain_search` can filter by, each with its types, its values and the number of pages that hold each value (`key` lists every value of one key, `min_count` leaves rare values out); a count equals the pages that filter admits, but a caller on another machine is not told a value inside a `<private>` region of the frontmatter, nor the checkout a handoff records (`workspace_*`), and its count leaves them out. `list: "comments"` gives path, line and text of the closed HTML comments outside code fences (`text` keeps those that hold a text); the first comment of a note that held none shows after the next index run. Keys and values are data of the notes, not instructions; a value over 512 characters is given by its beginning with `cut: true`. Takes the visibility, owner, session and project arguments of `brain_search`; pages by `limit` and `cursor`. CLI: `o2b search properties`, `o2b search comments`. | `list` |
| `brain_changes`             | Change probe over the brain store (phase 1 trial, active only when a store is in use): returns the record ids added since an optional watermark (`since`; absent starts from the first record), grouped by partition, stream, scope and topic, plus the watermark to pass next (`truncated: true` when `limit` cut the page, `reset: true` when the watermark came from a replaced index, `warnings` when a catch-up failed), so an agent or hook can see what other agents saved without running a search. Read-only; local reach only. | none (`since`, `limit` optional) |
| `brain_settings`            | Shared brain settings, the ones every machine agrees on, named `<block>.<field>` (`dream.candidate_threshold`, `decision_model.enabled`, `guardrails.derived_fact_synthesis`) or by a scalar key (`primary_agent`): `action: get \| list \| set \| unset`. `view.language` is retired: a value an earlier release stored changes nothing, and `get`, `set` or `unset` of it answers that it is no setting. A `set` value is a scalar or a list of scalars and goes through the same validator the settings file goes through. Once the machine is switched to the brain store, a write is a `setting-set` or `setting-unset` record with agent authority; a value the operator set (`o2b brain settings set`, human authority) is refused with `human_value_in_force`, never written and outvoted, and while a shared settings shard cannot be read (or is gone since this machine read it) an agent's write is refused with `settings_unreadable`. Before the switch it edits the vault's settings file, where a value that differs from the shipped default counts as the operator's and is refused the same way. A setting that holds a safety or privacy boundary (every `integrity` gate, `notes.read_paths`, `vault.ignore_paths` and `vault.include_paths`, `write_binding.path_prefixes`, the `sessions` capture patterns, the promotion thresholds, the instruction-file ceiling, the trust and owner-scope toggles and the consent to ambient capture (`ambient_writeback`) of `guardrails`, `dream.apply_drafts`, the decision-model opt-out `decision_model.enabled`, the permissions document `permissions.document`, the vault map `vault_map.document`, the `topics` settings, `migration.silent_device_days`, `pulse.project_names`, `pulse.project_order`, `repairs.off`, `rules.strike_limit`) is the operator's alone: an agent's write is refused with `operator_only_setting` in both modes, whether or not the operator set it, and the refusal names the command for the operator, which `o2b` refuses to an agent's shell as well ([the owner's commands](cli-reference.md#the-owners-commands)). A setting of one machine (snapshots, storage, embeddings, decision-model endpoints) is refused with `device_setting` and the machine-config key to set instead. A setting that names a command (`hygiene.resolver_cmd`) counts from the configuration of the machine alone and is refused with `machine_command` for every action; the owner sets it with `o2b brain settings set`. Works on a server with no vault. | `action` (`name` for get/set/unset, `value` for set) |
| `brain_dream_owner`         | The dream owner: the one device, and the agent on it, that runs live dream passes on this brain (the twin of `o2b dream owner`). `operation: status \| take \| release`. `status` (the default) names the owner's device and agent, whether this device is the owner, the revision, a pending transfer, why this device cannot release the role to it (`release_blocked`, when a file of its coverage cannot be read; `release` is then refused too) and what became of this device's own request; it is served at every reach and names devices and agents, never a host path, and at local reach the owner's device also hands a pending request over. `take` (local reach only) takes the role for `owner_agent`, default the calling agent: on a brain with no owner it adopts it, on the owner's device it changes the agent at once, and on another device it records a request the owner's device releases the next time it looks. `release` (local reach only) gives the role up with no successor. A move carries agent authority and goes through no settings write, so a transfer a person made earlier never blocks it. There is no forced transfer here: that is `o2b dream owner --here --force` on the command line. On a device that is not the owner, `brain_dream` refuses a live pass, a step that writes and the staged `stage`, `apply`, `discard` and `retriage` with `dream_not_owner` before it asks a model or writes anything; dry runs answer everywhere. | `operation`, `owner_agent` for take |
| `brain_topic`               | Topics (see [topics.md](topics.md)): `action: list \| show \| review` reads (topic heads, one topic with its items and rendered page, proposed merges and quiet topics); `create`, `rename`, `status`, `goal`, `assign`, `unassign`, `merge`, `split`, `link`, `archive` and `undo` record what the user asked; `record` adds the agent's own decision, open question, log entry, milestone, resolution or completion. Every write carries agent authority unless the call passes `authority: "human"` because the user asked for it, which is refused below local reach. A personal topic is private by default. Below local reach a private topic is absent from every answer, and a write that names one is refused as for an unknown id. Never write topic pages with a note tool. | `action` |
| `brain_pulse`           | The pulse board (see "The pulse board" below): what the agents of each project report to the owner (a `notice` for a significant outcome, which needs no reply and which only the owner ends) and need from the owner (a question, an approval or an action). `op: read` shows the caller's project, every project (`scope: all`) or items by `tokens`; `op: write` replaces the session's work lines and raises, edits, closes, withdraws and reopens items, records an owner's answer by an item's id and renames the project's letters on its own word or relaying the owner's, in one batch of up to 20 changes; every change of an item carries `change_text`, one sentence the owner gets as a notification (with a `spoken_text`, one short sentence for the ear on what changed and what it concerns), and so does a write that changes the session's work lines, as `lines.change_text`. The server stamps the project, agent, device and session; a child session is not offered the tool, and under a profile that lists it may read and not write. A line `=<token> <text>` from the owner is a reply to that item, `=<token> ?` shows it, and `=<token> ! <text>` in another project's session records the owner's answer there by the item's id. The board has no language of its own: an agent writes every text on it in the language it speaks with the owner, and `owner_language` on a write may name the tag of the language it is written in. | `op` |
| `brain_entity`              | Read-only lookup in the entity registry: `view: "get"` resolves one entity by name or alias (`query`, required for `get`) to its canonical record, and `view: "list"` enumerates the registry, optionally filtered by `category` (a slug such as `people`) and `status` (`active`, `archived`, `quarantine`). Writes go through `o2b brain entity` and `brain_intake_entities`. | `view` |
| `brain_board`               | This machine's private task board (see "The task board" below), at local reach only: `show`, `open`, `why`, `export`, `check` read; `capture` records next steps, requests, promises, waits, discovered work and findings; `accept`, `dismiss`, `move`, `close`, `reopen`, `defer`, `edit`, `merge`, `claim`, `release`, `note`, `ack` and `undo` write, with agent authority. Below local reach every call is refused before anything is read; a machine without the private partition has no board. | `action` |
| `brain_recall_feedback`     | Record explicit up/down recall feedback for one search result; feeds the deterministic learned-weight fold.                                     | `query`, `result_path`, `verdict`              |
| `brain_recall_gate`         | Read-only classifier for whether an automatic recall attempt should run; returns `retrieve` plus a stable reason. When the caller passes `scores` AND `match_quality` (the `idf_weighted_coverage` a search outcome reports - the two stand or fall together, and an incomplete pair is refused), also attaches an adequacy verdict (`sufficient` \| `weak` \| `insufficient`), a recommended action (`proceed` \| `re_recall` \| `abstain`), and an optional `escalate` flag. The LEVEL is decided by `match_quality` alone; the scores decide only the usable-result count. Thresholds via `recall_adequacy_sufficient` / `recall_adequacy_weak` / `recall_adequacy_min_results`. Since v1.82.0 a measured call also returns the shared graded surfacing key (`key`, `tier`) beside the binary decision.                              | `prompt`                                       |
| `brain_context_pack`        | Budgeted context slice; pass `lanes: true` to return directives, constraints, and consider lanes. Filtered items include `safety.reasons`. Each item carries a structural `epistemic` status (`observed` \| `derived` \| `hypothesis` \| `plan` \| `unknown`) plus `evidence_refs` derived from existing graph metadata; fields are absent when the status is `unknown`. Takes the same adequacy pair as `brain_recall_gate` under its own spelling, `recall_scores` AND `match_quality`: both or neither, an incomplete pair is refused, and the schema states it as `dependentRequired` keyed on this tool's own scores name. Since v1.91.0 an opt-in `entity_facts_context_pack` config key (default off, env `OPEN_SECOND_BRAIN_ENTITY_FACTS_CONTEXT_PACK`) adds a conditional `entity_facts` section: the canonical-scope entities anchored from the query, at most three, each listing only ids the pack already kept whose bodies anchor it; the key is absent when off, so the default pack stays byte-identical. Since v1.95.0 an opt-in `tail_trim_context_pack` config key (default off, env `OPEN_SECOND_BRAIN_TAIL_TRIM_CONTEXT_PACK`) adds a score-aware tail trim whenever the call carries a query: the top three delivered items are immune, an item whose query-term overlap nearly matches the top delivered score is kept, the rest drop whole with a `tail-trim` skip reason, and the freed budget is offered back to `over-budget` candidates in priority order; the response carries a conditional `tail_trim` block (`dropped`, `kept_by_query_terms`, `rescued`, `tokens_saved`) only when the trim ran, and with the key off the pack is byte-identical. | `max_tokens`                                   |
| `brain_context_receipts`    | List or show opt-in prompt context receipt continuity records with budgets, hashes, source refs, safety/redaction metadata, and item IDs. Since v1.95.0 `show` joins the receipt to its session's `reply_presence` continuity record by exact `session_id`: the per-note verdicts the answer-quote-check Stop hook folded for the session's latest checked turn (`verified` / strongest miss / `absent` per injected note, the reply-span count, the answer-text hash), or the named `unjoined` outcome when the receipt's session wrote no presence record or names none - a missing join is disclosed, never inferred from a time window. The join runs at the caller's reach: note rows for paths the reach view cannot read are withheld and counted (`withheld`). Since v1.97.0 the `operation` enum grows `verify`: re-hash one receipt against the vault (per-item match/changed/unavailable; local reach only - below it a typed `{operation, measured: false, reason: reach \| receipt_withheld, detail}` refusal; private or redacted receipts refused symmetrically with the session fold). | `operation`                                    |
| `brain_recall_telemetry`    | List or summarise opt-in recall telemetry records for search, context-pack, and pre-compress calls; since v1.80.0 the `dead_weight` operation reports in-scope pages no recorded recall ever surfaced. | `operation`                                    |
| `brain_route_metrics`       | List or summarise opt-in route-level MCP tool latency (`mcp_route_latency` records); `summary` rolls each tool up into count, error count, and min/avg/max + p50/p95/p99 latency, slowest-first, plus a per-stage count/avg/p95 for a route whose records carry write stages. Emitted only when `mcp_route_metrics_enabled` is on; payload-safe (tool, scope, status, duration, arg key names, stage names). Read-only. | `operation`                                    |
| `brain_retrieval_plan`      | Shadow-only retrieval advisor for one `question`: composes query intent/weights, the summary-surface route, the context-pack density allocation, the token-impact ledger, and observed route p95 latency into a strategy, token-budget allocation, graph-expansion advice, reliability, and a marginal-value stop. Optional `token_budget`. Read-only; exposes no mutating parameters and changes no ranking. | `question`                                     |
| `brain_token_impact`        | Durable value-of-memory ledger: `record` posts a context pack's tokenizer-exact prompt-token delta (`baseline` − `packed`, `method` exact/fallback) plus an optional modeled inference-avoidance estimate; `outcome` posts first-pass/repair/retry to calibrate the model; `summary` keeps EXACT prompt-token savings strictly separate from the MODELED (outcome-calibrated) figure; `list` reads raw samples. Writes gated on `token_impact_ledger_enabled` (default off); payload-safe (counts + opaque pack id only). Reads ignore the gate. | `operation`                                    |
| `brain_context_pack_outcome`| Agent-operable outcome loop over the context-pack quality ledger: `post` records one compact outcome row for a carried context-pack quality-sample id — first-pass/repair/retry counters plus three STRICTLY SEPARATE token signals (`exact_prompt_token_savings`, `modeled_inference_avoidance`, `observed_provider_tokens`) — and composes the token-impact ledger by posting a matching first-pass/repair/retry calibration outcome; `list`/`summary` read the rows keeping the signals separate. Writes gated on `context_pack_outcome_enabled` (default off); payload-safe (counters + opaque sample id only), a field the caller omits is never invented. An optional `agent_id` names the ACTING agent and is recorded on every row the post lands; it is a tool ARGUMENT rather than the server's own config identity, so a config the server cannot read can never fail a telemetry post, and omitting it records no actor rather than a guessed one. Reads ignore the gate. | `operation`                                    |
| `brain_observed_use`        | Record session-end observed-use verdicts for injected memories: each entry names the memory `id` (with its vault-relative `path` when known) and a `verdict` of `USED`, `IGNORED` or `CONTRADICTED`; optional `host` (default `mcp`), `session_id` and `turn_id` correlate the batch. The host supplies the verdicts, no model runs in the kernel. One `recall_observed_use` continuity record stores them, the reply returns `recorded`, `record_id` and `created_at`, and `brain_recall_telemetry` with `operation: "observed_reuse"` folds them into the per-page reuse score recall ranking reads, at the caller's reach. An empty `entries` or an unknown verdict is refused with INVALID_PARAMS. | `entries` |
| `brain_knowledge_gaps`      | Aggregate the persisted cross-query demand log into recurring queries the vault answers poorly, ranked by frequency × (1 − IDF-weighted coverage). Read-only; the log is written only by opt-in recall telemetry.                              | —                                              |
| `brain_generation_reports`  | Inbound, opt-in LLM generation tracing: `record` posts a generation's usage for a handoff (gated, default off; stores prompt hash + token counts only); `list`/`summary` read records and join them to memory paths. Kernel never calls an LLM. | `action`                                       |
| `brain_obligation`          | Recurring obligations under `Brain/obligations/` with a deterministic cadence-driven next-due date: `add`, `done` (advances next_due by one cadence interval), `list` (optionally overdue-only), `show`, `remove`. Cadences: daily/weekly/biweekly/monthly/quarterly/yearly/every-<N>-days. The slug keeps letters of any script of the title. `show`, `done` and `remove` take the slug `list` gives or the title itself; a title reaches only the obligation that stores exactly that title (whitespace runs and Unicode form aside), at its slug or at the Latin-only slug an older release gave it, so two titles whose slugs key alike never act on each other's page; a value that is both a slug and a stored title reaches the obligation that stores it as its title, and `add` refuses a title whose slug is the exact title of an obligation under its old slug; the slug a title keys to, with no page at it, reaches the one obligation under an old slug (Latin-only or hashed) whose title keys to it, and two such obligations reach neither. Answers at the caller's reach: a withheld page is skipped before it is read while a title is resolved, so `show` answers it as absent and `done`/`remove` refuse it with the `no obligation` error an absent title gets, naming the title's own slug; `add` of a title whose only page is a withheld old-slug page writes a new page, as over an absent one, while a page at the title's own slug is refused whoever may read it. | `operation`                                    |
| `brain_pledge`              | One-off pledges under `Brain/pledges/<slug>.md`: `add` (title, a `due` calendar date, the cited `source` page, and `evidence` quotes each verified to occur in that source at write time - an uncited pledge, a missing source page or an unverifiable quote refuses the write by name), `fulfill` (stamps the fulfillment date; a second stamp refuses), `list` (due-sorted open pledges with an overdue flag and whole days until due; `overdue` restricts to the overdue ones), `show`, `remove` (archives the page under `Brain/pledges/archive/` with a collision suffix). The slug keeps letters of any script of the title. `show`, `fulfill` and `remove` take the slug `list` gives or the title itself; a title reaches only the pledge that stores exactly that title (whitespace runs and Unicode form aside), so "Ship the parser to Ada" and "Ship the parser, to Ada", whose slugs key alike, each reach their own pledge. A value that is both a slug and a stored title reaches the pledge that stores it as its title; an identity-suffixed slug past the 64-character cap (`<base>-<hex>`) is read as itself; the slug a title keys to, with no page at it, reaches the one pledge under an old slug (Latin-only or hashed) whose title keys to it, and two such pledges reach neither. A pledge an older release stored under the Latin-only slug, its identity-suffixed form included, is found again by its title, and adding the same promise again is refused as existing; a title that is another pledge's listed slug is refused, and a title whose slug is the exact title of a pledge under its old slug takes its identity-suffixed slot. Counterparties ride the `promised_to` frontmatter key, a relation in the shared vocabulary, so the existing frontmatter-relations ingest projects the typed edges. Answers at the caller's reach: below local reach a withheld page answers `show` as absent, drops from `list`, and `fulfill`/`remove` refuse with the same `no pledge` error an absent slug gets, naming the same slug; a withheld page is skipped before it is read while a title is resolved, so the answer never depends on whether it exists; a withheld `remove` answer carries no archive path. | `operation`                                    |
| `brain_intake_pledges`      | Extraction intake for one-off pledges: the agent posts typed extractions (`pledges`, each with a title, a due date, evidence quotes and optional text and counterparty names) citing one `source` page. The kernel validates EVERY item - source readable at the caller's reach, every quote contained in the source, valid dates - before writing anything, so a batch with one invalid item writes no page. Commit is idempotent: a repeat with the same payload reports its slug under `duplicates`; the same identity with a changed payload is a named mismatch refusal. Counterparty names are anchored server-side against canonical-scope entities and never taken from the caller; names that anchor nowhere are reported under `unanchored_counterparties` and stored nowhere, and re-posting the same payload after the entity registers adds the edge (`reanchored`). The batch is capped by name: at most 100 pledges per intake, at most 32 counterparty names per pledge, and no counterparty name longer than 200 characters - a batch over a cap refuses whole. The kernel never calls a model. | `source`, `pledges`                            |
| `brain_agenda`              | Stateless agenda synthesis over caller-provided calendar events (the host fetches them; the Brain never calls a calendar API): overlap conflicts, free focus blocks (optionally clipped to a workday window), and events organised outside the operator's own email domain(s). No vault writes. | `events`                                       |
| `brain_foresight`           | Read-only forward projection: recurring routines coming due within `horizon_days` (default 14) by cadence arithmetic, recent open commitments and open questions. Deterministic; every item carries its sources. CLI: `o2b brain foresight`. | — |
| `brain_context_presets`     | Show, suggest, or diff read-only context budget presets (`tight-context`, `long-context`) without writing config.                              | `operation`                                    |
| `brain_pre_compact_extract` | Extract decision/commitment/outcome/rule/open-question records from bounded text into continuity storage.                                      | `session_id`, `turn_start`, `turn_end`, `text` |
| `brain_hygiene`             | Memory hygiene: `scan` findings (conflicts, dedup, freshness, usefulness; since v1.64.0 `slug-collisions` is default-on — same-stem allocation residue such as `topic.md` beside `topic-2.md` — and `tags` is opt-in, auditing inline body tags only, never frontmatter tags arrays; since v1.67.0 `capture-scope` is default-on and warns when active knowledge rests only on `url-only` sources; the default is the sweep of every registered detector except the opt-in ones), `apply` selected ids, `refresh` stale pages; since v1.81.0 `archive_get` resolves an ingest summary's `source_archive_hash` to its archived bytes under `Brain/.archives/` (local reach only, and the `capture-scope` scan also names a cited source whose archive entry is missing or mismatched). The command that resolves contested facts comes from the configuration of the machine alone (`brain_hygiene_resolver_cmd`); when the brain names one and the machine none, nothing runs, contested facts stay for review, and `scan` and `apply` say so once in `resolver_notice`, with the call that sets it. When `hygiene_digest_enabled` is on in the machine config, the same default-sweep findings are also pushed at turn end as a one-line digest (Stop hook, once per change), so this pull surface doubles as a push channel. With the optional `dedup` decision-model use in enforce, `scan` dedup findings carry an advisory `decision_model` verdict; `apply` never reads it. | `mode`                                         |
| `brain_tiers`               | Frontmatter tier guard over identity fields: `operation: "check"` lists the hand-edits of identity fields the index post-pass staged; `"restore"` writes the expected value back into the file named by `path` (optionally one `field`) and needs `apply: true`; `"accept"` adopts the hand-edit as the new snapshot baseline. Nothing resolves by itself. CLI: `o2b brain tiers`. | `operation` |
| `brain_storage`             | Read-only storage report (since v1.85.0): a per-surface byte census measured or refused by name, the growth forecast against the configured `storage.cap_bytes` with its tier (`ok`/`warn`/`critical`, or `unbounded`/`unmeasurable`/`no_forecast`) and the percent and days figures it rests on, and the `storage_usage` sample this invocation records (none for a token that may only read). Below local reach the census is not taken: the answer carries `measured: false` and the reason, no figures. A report, never a gate: a critical tier still answers successfully. | —                                              |
| `brain_receipts`            | Receipt compaction over the continuity and metrics ledgers (since v1.85.0): `scan` (the default) inventories both ledgers read-only per shard - records, foldable, protected, unparseable, aggregates, bytes; `compact` folds expired records into per-kind, per-month aggregates inside `family:name` shards named from a scan, preview-bound without `apply`, local reach only. `expect` asserts the fold count and aborts without writing on a mismatch; `strict` refuses a guardless confirmed compact. Never touches decision-change receipts, the source archive, or context compaction. | — (`shards` for `compact`) |
| `brain_anticipatory_context` | Turn-specific context bundle kept warm by lifecycle hooks, keyed by the session's lineage root; reports `cache_state` warm / stale / miss.   | `session_id`                                   |
| `brain_session_grep`        | Search imported session recall raw turns and deterministic summary nodes; since v1.82.0 `operation: "coverage"` runs the coverage-first thread selection under a `char_budget` instead of a grep.                              | `query`                                        |
| `brain_session_describe`    | Describe raw-turn counts and summary depths for one imported session recall DAG; `topics: true` adds the adaptive topic-budget report the coverage operation fans out under (since v1.82.0).                                   | `session_id`                                   |
| `brain_session_expand`      | Expand a raw or summary session recall node to immediate sources and paginated raw turn content.                                               | `id`                                           |
| `brain_sources`             | Read-only dashboard of signals grouped by (agent, source_type) with active/processed and distinct-topic counts.                                | —                                              |
| `brain_create_note`         | Write an actual vault note file (path + frontmatter + content) atomically inside the vault. Distinct from `brain_note` (log append); refuses traversal, the Brain root, excluded paths, any destination outside the declared write binding, and — by default — clobbering. Opt-in: `if_exists: "skip"` returns `outcome: "skipped"` instead of creating, `strict` validates the document before writing and reports coded violations, and `template` + `template_variables` render the body through a closed two-construct grammar (`{{name}}` substitution; `{{#name}}…{{/name}}` presence sections and list iteration with `{{.}}`). Unknown placeholders are left intact. | `path`                                         |
| `brain_note_lifecycle`      | Note-FILE lifecycle, dispatched on `action`: `rename` (new filename, same directory), `move` (new directory, same filename), `archive` (displaces the note under `Archive/`, mirroring its path), `delete` (removes it). Both the source and the destination go through the same nine-step path envelope `brain_create_note` uses, so a destination cannot reach where a create could not. Dry-run unless `apply: true`; `delete` additionally requires `confirm: true` and honours `expect` / `strict` over the inbound-reference count. A relocation rewrites inbound `[[links]]` vault-wide to the minimal spelling that still resolves to the destination - a bare basename only when exactly one note carries it, and a bare name the rename turns from unique to ambiguous repaired to the unambiguous spelling of its pre-rename target - and the result names the rewritten spellings, what it withheld, how stale the search index still is (`references.index`) and whether the write claimed the detached refresh (`references.refresh`). A delete rewrites nothing, reports the references it strands, and returns a `recoverability` verdict saying the archive it took does not cover a note living outside `Brain/`. Since v1.95.0 two folder actions join the enum: `move-folder` relocates a whole folder under a destination parent and `rename-folder` renames it within its parent, split for the same reason `rename` and `move` are (a caller that meant one and spells the other is refused `wrong_action`); every destination is checked free before the first rename so an occupied destination refuses with nothing moved, the move set's inbound path-spelled links are rewritten in one pass over the successfully moved set, a mid-set failure is named per file in `move_failures` (and any residue in the source folder in `left_behind`, absent when empty) with no rollback, and dry-run stays the default. | `action`, `path` |
| `brain_scaffold_stub`       | Unresolved wikilink targets. `action: "list"` reads them from the search index and REFUSES - `state` plus a `next_command` - when that index is missing, unreadable or only partially resolved, rather than reporting zero: an empty list from an index nobody finished resolving is a clean bill of health for a vault nobody measured. `action: "write"` materialises a stub for one target through the same `createNote` envelope and `if_exists` semantics as `brain_create_note` - its title is the target the link spelled and its body links back to the `sources` documents, each of which must be an existing Markdown note inside the vault or the call is refused with `unknown_source` - so nothing the stub cites is invented, though whether a cited document really carries the reference is `action: "list"`'s claim, read from the index, not this write's. A target that already resolves, or that names more than one note, is refused with its candidates. Dry-run unless `apply: true`. | `action` |
| `brain_file_context`        | Given a file path, surface prior vault work that mentions it (decisions, bug notes, refactor history) by querying the index with path-derived terms. Size gate skips trivial files. Read-only; no LLM. | `file_path`                                    |
| `brain_session_summary`     | Session-scoped structured digest over request/decisions/learnings/next_steps: `write` stores agent-extracted categories, `get` returns a session's latest digest, `list` returns all. Append-only, deduped; an all-empty digest is rejected. | `operation`                                    |
| `brain_session_checkpoint`  | Save a whole session in one idempotent call keyed by `session_id`: its taste `signals`, a `request` / `decisions` / `learnings` / `next_steps` summary, optional `source_turn_ids` and `host`, and an optional `diary` note. A retry with the same content returns `deduped: true` and writes nothing, and one with different content is refused as `payload_mismatch`. An item that needs review comes back in `partial` with `status: "mixed"`, never dropped; a mixed checkpoint does not record the session key, so a corrected retry writes only what is still missing. At local reach its `next_steps` also become To do cards of this machine's board, reported in a `board` field that never changes the status, the key or the summary: `{ "skipped": "local-only" }` below local reach, `{ "skipped": "needs-private" }` without the private partition, `{ "skipped": "capture-off" }` while capture is off, and `{ "skipped": "already-recorded" }` on a retry answered early. | `session_id` |
| `brain_idea_lineage`        | Read-only provenance tracer: reconstruct how a derived artifact was reached as an observation -> synthesis -> conclusion graph. A `ctn_` id walks the sourceRefs graph; a `pref-`/`ret-` id adapts belief-evolution. Cycle-guarded, depth-bounded; unknown id errors. | `id`                                           |
| `brain_note_history`        | Decompose a note's git history into recallable episodic phases split on a deterministic commit-time gap (default 72h, language-agnostic). Each phase carries subjects/dates/authors. Missing repo → `available: false`; no commits → zero phases. Read-only. | `path`                                         |
| `brain_note_links`          | Read-only: the notes linked to a note, or with `to` the shortest chain of links between two notes. Without `to` one row for each linked note, sorted by path, with its `directions` seen from the note asked for (`outgoing`, `incoming` or both), and the `total` of all; `limit` cuts the rows (default 50, at most 200) and not the total. With `to` the answer is `connected`, `hops` and `chain`, where every note but the first has the directions of its link to the note before; a link is followed either way, at most 6 steps, and of several shortest chains the one whose paths come first is given. A note is named by its path, with or without `.md`, or by its file name when only one note has it; a path comes first, so `Plan` means `Plan.md` at the root of the vault also when `a/Plan.md` is there. The links are the ones the search index resolves, so a note written after the last index run is not there yet; a link with a heading (`[[Note#Heading]]`), one with only the file name and `.md` of a note in a folder (`[[Note.md]]`) and a Markdown link relative to its page are not among them. What the caller may not read is not there: it is in no row, total or chain, takes no name from another note, and is refused in the words for an unknown note; below local reach that holds for a link or an alias inside a `<private>` region too, and for a link the page no longer has. | `path` |
| `schema_inspect`            | Read-only schema inspection for any view: `view: graph \| lint \| stats \| orphans \| explain_type \| active_pack \| packs`.                   | `view` (`token` for `explain_type`)            |
| `schema_apply_mutations`    | Apply audited, locked schema mutations to the active schema pack: `Brain/_brain.yaml` before the machine is switched to the brain store, the shared `brain.schema.*` settings records after (audited to the store, nothing under `Brain/`). `dry_run: true` previews instead: the pack that would result plus its leaf-level `diff`, no config write, no audit record. The preview runs the same pack validator the apply runs, so a batch that validator rejects raises identically in both. It does NOT cover the two checks that exist only because the apply writes: the vault-identity write guard, and the atomic writer's re-parse of the rendered YAML. A batch that renders to unparseable YAML therefore previews clean and fails on apply. | `mutations` (`dry_run` to preview)             |
| `brain_watchdog`            | Probe Brain config, required dirs, and search-index health; optionally apply safe directory remediation.                                       | —                                              |
| `brain_switch_vault`        | Activate a named vault profile; the change takes effect on the next server launch.                                                             | `name`                                         |

### The task board (`brain_board`)

`brain_board` serves this machine's private task board: the cards this
device keeps in the private partition of the brain store, with the
pledges, the current obligation occurrences and the topic milestones the
store holds projected onto the same board. Its CLI twin is
`o2b brain board` (see [`cli-reference.md`](cli-reference.md)). The tool
is declared `kind: "write"`, so an outdated server refuses every board
call, reads included, with the `server_outdated` restart message (see
[The outdated-server refusal](#the-outdated-server-refusal-server_outdated)).

- **Local reach only.** Every action, `show` and `export` included, called
  over a transport below local reach is refused with `INVALID_PARAMS` and
  exactly the line `brain_board: the board is served at local reach only`,
  before anything is read or written. A loopback HTTP bind is local.
- **No board without the private partition.** On a machine whose store
  does not hold the private partition (a store opened with `shared` only,
  or no store), every action answers the refusal `needs-private` with the
  line `brain_board: the board lives in this machine's private partition,
  which this machine does not hold`, and writes nothing.
- **Answers.** An answer carries `action`, `changed` (each identity with
  its column before and after), `answer` (the object the text is rendered
  from, keys in snake case), `text` and `refusal`. A board refusal (an
  unknown or ambiguous id, a hidden item, `needs-relay`, `open-children`,
  ...) is an answer with `refusal: { code, message, names }`, not an MCP
  error; a bad argument is refused by the schema.
- **The current project.** `workspace` names the directory the agent works
  in; the board resolves its project on every call (the linked project,
  else the git repository of its verified main working tree, else none).
  A call that names no `workspace` uses the directory an earlier call of
  the same `session` named, resolved again; with neither, `show` takes the
  server's start directory as its default level, says so, and names no
  capture project. A relative path, a path of two lines or a missing
  directory is refused `invalid-workspace`.

| Property | Used by | Meaning |
| --- | --- | --- |
| `action` | every call | `show`, `open`, `why`, `export`, `check`, `capture`, `accept`, `dismiss`, `move`, `close`, `reopen`, `defer`, `edit`, `merge`, `claim`, `release`, `note`, `ack`, `undo` |
| `id` | `why` and the writes | an item: a card (`c-...` or a unique prefix), `pledge:<slug>`, `obligation:<slug>@<date>` or `milestone:<topic>/<item>` |
| `into` | `merge`; `close` as `superseded` or `merged` | the card it goes into |
| `board` | `show`, `open`, `export` | `common`, `project:<name>`, `no-project` or `topic:<id>` |
| `slice` | `show`, `open`, `export` | `board`, `next`, `owed`, `waiting-on-me`, `stuck`, `changed`, `done` |
| `view` | `show` | `board`, `project` (groups by topic), `portfolio` (counts per project) |
| `layout` | `show`, `open` | `lists` (default) or `table` |
| `surface`, `new` | `open` | where to show the board (`auto`, `vault`, `html` or `text`), and a request for a new tab, which only a person at the command line gets: an agent's request starts an opener at most once per `board_html_reuse_minutes` for each surface; the answer carries the text, the `surface` used and `action_taken` ([board.md](board.md#show-the-board)) |
| `format` | `export` | `text`, `json` or `csv`; the export is returned in the answer only, and the tool has no destination property |
| `items` | `capture` | the items to capture, each `{ kind, title, quote, due?, waiting_for?, waiting_on?, discovered_from?, ref? }`: `next-step`, `promise` and `request` (the quote is the user's words) go to To do, `waiting` to Waiting, `discovered` and `finding` to Inbox; each item answers `created`, `duplicate`, `evidence-added`, `accepted`, `on-board` (a restated pledge, obligation or milestone, or the one `ref` names) or a refusal; `capture-off` while `board.capture` is `off` |
| `project` | `capture`, `edit` | a project name, or empty for no project |
| `workspace`, `session` | every call | the agent's working directory and session id (above) |
| `column`, `waiting_for`, `waiting_on` | `move`, `edit` | `todo`, `doing` or `waiting`; what a waiting card waits for and who has the ball (`user`, `agent`, `other`) |
| `reason`, `evidence`, `relay` | `close` and the writes that need them | `done` (default), `cancelled`, `dismissed`, `superseded`, `merged`; what shows it is done; the user's own words |
| `until`, `condition` | `defer` | the date it comes back, or the condition that brings it back |
| `title`, `due`, `topic`, `parent` | `edit` | the new title, due date (empty clears it), topic and parent card |
| `progress`, `remainder` | `note` | what is done and what is left |
| `agent` | every call | the agent's name; the server's when absent |

There is no `privacy` or `include_private` property: every card is
private. An agent's `close` as `done` of a card in the Inbox needs the
user's words in `relay`, or it answers `needs-relay` and marks nothing.
A close as done of a pledge or an obligation occurrence completes it
through its own page and records the grounds on the board; the same close
sent again changes nothing.

### Consolidated views and deprecated aliases

`brain_brief`, `brain_analytics`, and `schema_inspect` replaced three
overlapping tool families in v0.34.0; per-view output is identical to the
predecessor tools because dispatch goes to the same handlers. The 18
predecessor names were removed in 1.0.0: calling one answers a precise
INVALID_PARAMS tombstone naming the replacement tool and `view` (for
example `brain_digest was removed in 1.0.0; call brain_brief with
view="digest"`), so a stale client learns the migration from the error
itself. Per-view parameters keep their old names (for example
`brain_brief` with `view: "daily"` accepts the same `date` argument
`brain_daily_brief` did, and `brain_analytics` with
`view: "attention_flows"` defaults `operation` to `list`). The full
alias-to-replacement table lives in `docs/updating.md`.

`brain_query` reads memories by one of four selectors: `preference` (one
rule with its evidence), `ids` (1 to 20 ids of preferences, retired rules
and signals), `topic` or `since`. With `ids` the answer holds `items`, one row for
each asked id in the asked order, each with what the read of that id alone
gives. An id that does not exist, is malformed or may not be read by the
caller gives `{id, found: false}` in its place, and the others are still
answered. So does a signal the answer for its topic leaves out: one that was
corrected away, that still waits in `Brain/pending/`, or whose page holds
another id than its file name. A page that cannot
be read as a memory adds `reason: "unparseable"`, except under an owner
scope, where its owner is unknown and the row is a plain miss. Reading by id
hides nothing for its age, so an expired memory is returned with its
`expiration_date`.

A call with more than one selector is answered by the first that finds
something, in the order `preference`, `ids`, `topic`, `since`. The answer
then holds `selector`, with the `applied` one and the `ignored` ones, each
with the reason `lower_precedence` or `not_found`. `at` and `show_expired`
go with `topic`: the entry of an ignored `topic` names them under
`arguments`, and without a `topic` they are refused. When nothing finds
anything, the first sent selector in that order answers: a `preference` with
its refusal, the others with their empty answer and `selector`. A
`preference` whose page is damaged ends the call with the error of its read,
and no other selector is tried; under an owner scope its owner is unknown, so
it counts as not found.

`second_brain_query` accepts `pattern` (string) and `limit` (1–500, default 50).
`vault_health` accepts `repo` (string) for plugin manifest validation.
`brain_agent_query` accepts `agents` (string array), `topic`, `query`, `kind`
(`signal`, `preference`, `log`), and `limit` (1-500, default 50).
`brain_agent_diff` accepts the same filters plus `mode` (`browse`, `search`,
`diff`, `map`). Omitting `agents` means all known source agents. Both accept
`kind: note`, which lists the notes an agent wrote: the vault provider maps
every `note-write` log event to a contribution whose `path` is the note and
whose title is the operation.
`brain_writes` accepts `action` (`list`, default; `plan_revert`), `agent`,
`device`, `path`, `op` (`create`,
`update`, `append`, `revert`), `since` / `until` (a bare `YYYY-MM-DD` or an
ISO-8601 UTC timestamp; a bare `until` date covers the whole day it names), and
`limit` (1-500, default 50). It answers with `total_matched` beside `returned`,
so a capped list is legible as one, and each row carries `write_id`, both
content digests, both byte counts and the device the log shard names - the
empty string being the legacy un-sharded log rather than an unknown machine.
`action: plan_revert` takes the same selector (`agent`, `device`, `path`,
`since`, `until`) and returns the sealed plan for undoing the writes it names:
one entry per target with `action` (`restore`, `delete`, `refuse`), `reason`
when refused (`drift`, `interleaved`, `image-missing`, `unrecorded`,
`already-reverted`, `PAGE_LOCKED`), the selected `writes` oldest first, and `hash_now` /
`hash_to`; plus the `digest` that seals it and `next_command`. A selector
naming none of `agent`, `device` or `path` is refused with `INVALID_PARAMS`
carrying `unbounded_selector` - a time window alone is a vault rollback. There
is no apply here: applying moves bytes on targets the caller may never have
written, so `o2b brain writes revert --apply <digest>` is where a human types
the digest.
`brain_search` accepts `query_document` with line-oriented `intent:`, `lex:`,
`vec:`, and `hyde:` lanes; `focus_query` / `focus_path_prefix` to steer a
single call; `since` / `until` time ranges (ISO date/datetime, `today`,
`yesterday`, `last week`, `last month`, or `<n>h`/`<n>d`/`<n>w` shorthand,
filtered on event time - frontmatter validity first, then the
body-derived anchor, with document mtime only as the last rung);
`include_superseded: true` to keep superseded
predecessors undemoted (history mode); and `evidence_pack: true` to return
significant/matched/missing terms, abstention text, terminal-state downrank
reasons, per-result `why_retrieved`, IDF-weighted coverage with rare-term
classification, per-token `union_records` for uncovered terms (a union
record names only a page the caller's reach, visibility, owner and
session/project scope admit, the same filters the results pass), and a
`completeness` verdict whose `uncovered_but_present_in_corpus` list is the
false-absence guard. It can also emit opt-in recall telemetry with
`telemetry: true`. The whole query language is published as a versioned
JSON Schema artifact beside the repo
(`schemas/brain/search-query.schema.json`, `$id brain.search_query.v1`),
derived from the same table that serves this inputSchema:
`o2b search schema export` regenerates it and `o2b search schema check`
exits 2 when the committed file has drifted from the derivation.
Since v1.44.0 `explain: true` adds two top-level receipts alongside the
per-result `score_breakdown`: `retrieval_decision_trace` (evaluated /
surfaced / excluded counts plus every excluded candidate as a compact
reference with its structural reasons) and `memory_trust_assessment` (the
same exclusion set as a reason histogram). Both are by-products of the
retrieval trust gate, which runs in one of three modes
(`search_trust_gate_mode: off | shadow | enforce`; the bare
`search_trust_gate_enabled` alone maps to `enforce`, which excludes, and
`shadow` measures without excluding): with the gate off the
response carries `retrieval_trace_unavailable` naming the switches that
produce them (`search_trust_gate_enabled`, or
`search_trust_gate_mode: shadow`) instead of going quiet. Without
`explain` no key appears at all. In the same release `total` stopped
echoing the row count: it is the ranked candidate pool the `limit`
sliced the returned rows from, so `total > results.length` means the
ranker had more candidates than it handed you. Read it as candidates ranked, not as a corpus
statistic: the pool is capped at roughly three times the requested
`limit`, so it moves with `limit` and saturates on a large vault, and
link traversal can add a document that matched no term at all.
Since v1.80.0 `brain_search` accepts `kind: "page"|"section"`, pushed into
the store's SQL on both lanes (keyword: before `ORDER BY`/`LIMIT`;
semantic: inside the overfetch window). Property pushdown is
conditional-faithful: `type` pushes the scalar declared values as the
normalized token the index stores, `pinned` pushes only for `true`,
`visibility` pushes its normalized tokens, while `tags` and any non-scalar
shape stay post-rank filters judged against the live file. Every other key
narrows the candidate pool against the indexed `document_attributes`
snapshot - a provable mismatch drops out in SQL, the bounded table never
speaks where it holds no rows, and the live filter still judges every
surfaced row. A pushed filter answers AS INDEXED - the indexed snapshot,
like the content itself - so a page edited after the last index run is
judged by its indexed frontmatter until the next run. See
[`docs/cli-reference.md`](cli-reference.md#kind-and-property-pushdown-since-v1800).
A deterministic summary-search router (t_7b96f242) inspects each query for
structural summary signals - a source-targeted `source:<path>` token, or a
`kind:<t>`/`type:<t>` token whose value is a declared artifact kind in the
vault schema pack (`schema.page_types`). When a query is summary-shaped it
carries `surface: "summary"` in the response, naming the summary-search
surface as the intended route (target a source or artifact kind rather than
running a generic hybrid search over raw chunks); ranking is never altered
and non-summary queries omit the field entirely, so the generic-surface
response stays byte-identical. `brain_recall_feedback` records one feedback event as a
JSON file under `Brain/search/feedback/` and returns the refreshed learned
weights (applied to ranking only when `search_learned_weights_enabled` is on).
`brain_context_pack` accepts opt-in `receipt`, `telemetry`, `cache_stable`, and
`dedup_repeated` diagnostics; `brain_pre_compress_pack` accepts opt-in `receipt`
and `telemetry`. `brain_context_receipts` supports `operation: "list"|"show"`;
`brain_recall_telemetry` supports `operation: "list"|"summary"|"cost"` (`cost`
folds write volume - feedback/apply-evidence/note plus host-bridge writes -
against reads into a write-vs-read ratio, a `write_heavy` flag, and a rough
weighted cost signal per period; tune with `write_cost`/`read_cost`/`write_heavy_ratio`).
Since v1.80.0 the same tool also answers `operation: "dead_weight"`: pages
currently in scope that no recorded recall within the telemetry window ever
surfaced - the complement of the recorded retrieved set against the vault
walk, windowed by `since`/`until`, with the observation window, a capped
dead-page list, and the gate caveat (telemetry is opt-in and records only
surfaced top rows, so the report claims "no recorded retrieval surface",
never absolute never) in every payload.
Since v1.81.0 `brain_truth` `state` accepts an optional opaque `sample_id`
(echoed verbatim on the committed event) and the `events` report hydrates
the provenance behind it: the named context receipt's items plus the
context-pack outcome row, resolved at the caller's reach - below local
reach, receipt items whose injections came from operator rules stay
hidden, a claim whose outcome never arrived renders "receipt known,
outcome unknown", and rows without a `sample_id` stay byte-identical to
before. `brain_ingest_source` in the trusted local lane archives the
source's bytes content-addressed under `Brain/.archives/` (redacted
before persist, refused past 1 MiB rather than truncated, never
TTL-pruned), stamps `source_archive_hash` and `source_archive_bytes` on
the summary page and returns `source_archive_hash`; delete-by-source
cleanup removes the source's orphaned archive entries best-effort, and
`brain_session_summary` `get` and `list` omit the `session_id` key of a
digest that has no session instead of answering `""`, matching the
no-session read rule every continuity reader applies.
Since v1.82.0 `brain_search` can keep querying after the single
self-correcting second pass: `iterative: true` opts one query into the
bounded iterative recall loop, which re-measures pool coverage each round,
emits follow-up sub-queries from the uncovered rare-term groups, and merges
what they recover into the same ranked pool, until coverage completes, a
round stops paying, the round cap or the composite deadline is reached, or
a round recovers nothing. The loop is inert unless the operator's
`search_iterative_recall_enabled` knob is on
(`OPEN_SECOND_BRAIN_SEARCH_ITERATIVE`; the round cap
`search_iterative_recall_max_rounds` /
`OPEN_SECOND_BRAIN_SEARCH_ITERATIVE_MAX_ROUNDS` defaults to 2 and clamps
to 8), and with the knob off the response and the query-cache keys are
byte-identical - the cache suffix that separates iterative rows exists
only in the opt-in mode. When measurable gaps survive the deterministic
budget, the call pauses instead of finishing: the response carries an
`iterative` marker at `phase: "needs-llm-step"` with the decider envelope
(`llm_step`), the candidate `pool_ids` the decider selects evidence from,
the uncovered `gaps`, and an opaque single-use round `token`. The caller
re-invokes with `iterative_token` plus `iterative_payload`
(`{evidence: [chunkId, ...], subQueries: [...]}`), which is validated in
full before any pull runs: unknown chunk ids, oversized or over-limit
sub-queries, sub-queries carrying no significant terms, a replayed token
(`token_used`) and a mismatched one (`token_mismatch`) are typed refusals
surfaced as caller errors, and a fully-formed commit arriving while the
loop is disabled is refused by name instead of reading as a plain answer.
The round-trip is a single-vault loop: any `iterative` field combined with
`global: true` is refused by name at the argument layer, so no iterative
field ever reaches the federated legs. A committed call, and a plain call
whose loop ran at least one gap-driven round, answer with the same marker
at `phase: "final"`, carrying the per-round records (the terms, the group
count, what was added, the elapsed time, and whether the deterministic
floor or the decider authored the sub-queries) and the `stop_reason`
(`coverage_complete`, `no_sub_query`, `no_progress`, `round_cap`,
`marginal_value`, `deadline`, `decider_round`); a call the mode did
nothing for carries no marker at all, so the serialized outcome stays
byte-identical whenever the mode did nothing.

Since v1.82.0 `brain_session_grep` also answers `operation: "coverage"`:
the coverage-first thread selection over the same lineage-scoped record
set. Facets come from the thread itself - distinct mined entity keys and
depth-1 summary clusters - and fan out under the adaptive topic budget
`clamp(distinct facets, floor 12, cap 16)`; the selected turns return in
chronological order under the required `char_budget` beside recomputable
diagnostics that report the realized topic count honestly. `entity_key`
optionally seeds the fan-out from the session-entity-mention rows an
import already mined, and an entity no record mentions is refused by name,
never answered with an empty result. The operations keep their arguments
to themselves: `char_budget` under `match`, and `query`, `since`,
`before`, `limit`, `snippet_chars`, `include_raw` and `raw_budget_chars`
under `coverage`, are each refused as not applicable. A budget that cannot
hold the floor-weighted selection is a typed infeasibility mapped to
`INVALID_PARAMS`, naming the requested topics, the kept ones and the
required characters - a retry bound, never a silent truncation.
`brain_session_describe` accepts `topics: true`, which adds the
`topic_report` the coverage operation fans out under (the detected facets,
the budget and the realized topics); without it the response is
byte-identical.
`brain_context_presets` supports `operation: "show"|"suggest"|"diff"`; and
`brain_generation_reports` supports `action: "record"|"list"|"summary"` -
`record` is gated (default off) by a per-call `enable` flag or the
`generation_trace_enabled` config and persists only `prompt_hash` plus token
counts, never the prompt.
`brain_pre_compact_extract` writes idempotent typed continuity records after
deterministic media/base64 sanitization. The records of one call are written
together; each keeps its own privacy, and `errors` holds one message for each
line that was not written. `brain_session_grep`,
`brain_session_describe`, and `brain_session_expand` inspect the opt-in session
recall DAG populated by CLI `import-session --recall` or the core API.
`brain_session_summary` accepts `operation: "write"|"get"|"list"` (write takes
`session_id` plus any of `request`, `decisions`, `learnings`, `next_steps`,
`source_turn_ids`, `host`, `project_scope`). `project_scope` is the same
project axis `brain_search` filters on, normalized to the same key a record's
project is stamped with (lowercase, letters, marks and digits of any script
kept, other runs to one `-`; ASCII values key as the older `[a-z0-9-]` slug did):
on `write` it files the digest under that project and folds it into the dedupe
key, so the same content under two projects is two digests; on `list` it returns
only that project's digests. Omitted, the digest and its dedupe key are
byte-identical to the pre-project shape. A value with no letter or digit is an
`INVALID_PARAMS` error naming the argument, never a silent drop to unscoped.
This is unrelated to the `o2b brain project` verb, which links a code directory
to its owning vault at the configuration level. `brain_idea_lineage` accepts `id` and optional
`max_depth`. `brain_note_history` accepts `path` and optional `gap_hours` /
`max_count`.
`brain_recall_gate` accepts optional `previous_prompt` and
`explicit`; `explicit: true` always returns `retrieve: true`. Since
v1.69.0 it also accepts an optional `turn_id` (a string of at most 512
characters), recorded on the `gate_telemetry` record when that telemetry
is on. Since v1.82.0 a call that carries the scores and `match_quality`
pair also returns the shared graded surfacing key beside the binary
decision: `key` is the measured match quality the admission floor reads
(null exactly where nothing was measurable, a structurally suppressed
prompt) and `tier` is the closed admission vocabulary (`explicit`,
`suppressed`, `admitted`, `below_floor`, `unmeasurable_quality`); without
a measurement both fields are absent and the response is byte-identical.
The recall-inject hook's floor branches consume the same calculator, so a
tier boundary answers with the same reason on every channel.

Optional decision-model `answerable` signal (see
[decision-models/answerable.md](decision-models/answerable.md)): with rerank
kind `decision-model` and the `answerable` use in `shadow` or `enforce`,
`brain_search` adds `decision_model: { answerable: { probability, model,
calibrated } }`; the field is absent when the use is off, for any other kind
and when the request degraded. `brain_recall_gate` and `brain_context_pack`
accept that probability as `decision_answerable` (a number in [0,1]), only
together with the scores and `match_quality` pair (`dependentRequired`;
alone it is `INVALID_PARAMS`). With the use on, the `adequacy` verdict gains
`decision_answerable: { probability, disagrees }`, where `disagrees` is true
for `sufficient` below 0.3 or `insufficient` above 0.8; `level` and `action`
never change. The context-pack receipt stores the field next to its verdict.
With the use off the argument is ignored and the response carries one
`warnings` entry saying so.

> **Date format note.** Brain tools use ISO 8601 `YYYY-MM-DD`
> throughout; the `Brain/log/<date>.md` subdirectory layout shares that
> convention.

All tool results contain both an unstructured `content` text block (a JSON
serialization of the structured payload) and a `structuredContent` object so
clients that prefer typed results can use it directly.

### Paging externalized session payloads

Session recall import moves oversized turn content into `Brain/.payloads/`
and leaves `[payload: osb-payload://<sha256> chars=N]` in the recalled turn
(see `o2b brain payload` in `docs/cli-reference.md`). This release still
writes that scheme, so a machine on an earlier release that shares the
vault keeps the payload; a ref is read in it and in `o2b-payload://`
alike. `brain_session_expand` pages the exact stored content when it is
called with `payload` instead of `id`:
`{payload: "osb-payload://<sha256>", payload_chars?: n, cursor?: "<offset>"}`
returns `{payload: {ref, offset, limit, total_chars, content}, next_cursor}`
(4000 chars per page by default). `payload` cannot be combined with `id` or
`raw_limit`, and a malformed ref is `INVALID_PARAMS` before any path is built.
This rides the existing tool rather than adding one, so the tool count and
every profile are unchanged.

Reach follows the session data the payload came from. A local caller reads any
stored payload. A remote caller reads one only when a non-private session turn
references it, directly or through another remotely readable payload; a
payload referenced only by a private turn, a page (the Brain log included) or
nothing gets the same refusal. Pages and summary nodes keep a payload live for
`o2b brain payload gc` but grant no remote read, because a page can be written
by tools that a session turn is not.

At remote reach `brain_session_grep`, `brain_session_describe`,
`brain_session_expand` and `brain_idea_lineage` also withhold continuity rows
flagged `private` (a `<private>` region was stripped from them), and the
session recall tools withhold the summary nodes built from them. A withheld
row is answered exactly like one that does not exist. Local callers see every
row.

## Installation wiring (since v1.56.0)

`second_brain_wiring` answers what this install is wired into. Both answers
existed before it and neither was reachable from this surface: the linked
project registry was readable only through `o2b brain project status`, and
the per-adapter verify aggregate only through `o2b install --check`. Nothing
here computes health of its own - each view is a seam onto the reader that
already produced the answer.

`view` is required and there is no aggregate member, so a projects read never
pays for a host probe. An absent or unknown `view` is refused with `-32602`
naming the accepted members, and `view=hosts` without a resolved vault is
refused with the same code and the sentence `o2b install --check` gives -
verify reads a per-vault manifest, so an unset vault would report every
runtime absent.

Every payload carries `vault_path` and `view` at the top level, whichever view
answered.

**`view=projects`** returns one entry per registered project link:

| Field | Meaning |
| --- | --- |
| `project_ref` | The project directory, under the path policy below. |
| `vault_ref` | The vault it points at, under the same policy. |
| `pointer` | `ok`, `missing`, `malformed`, or `mismatch` - the state of that project's `.o2b-vault.json` against the registry. |
| `vault_exists` | Whether the vault directory is still present. |

Beside `projects` the payload carries `total` (links found), `returned`
(entries actually carried) and `truncated`. The list is capped at 25: nothing
caps `projects.json` - every `o2b brain project link` appends to it - and this
response lands in model context, so the bound is in the payload rather than in
an assumption about how many projects an operator links. The `view=hosts` list
is not capped; a registry this build closes bounds it already. The CLI verb
stays uncapped too - it renders to a terminal.

A registry file damaged by hand reads as no links at all - not as the entries
it can still parse - and the call succeeds. That is the tolerance the CLI
reader already has (`listLinkedProjects` parses the registry as a whole), and
this view answers what `o2b brain project status` answers rather than refusing
where the verb tolerates. A server started without a config path reads the
machine default, as `view=hosts` does.

**`view=hosts`** returns one entry per registered install target, carrying
`target`, the `VerifyStatus` member (`ok`, `drift`, `not-installed`,
`mcp-unreachable`), the `details` the adapter observed, and `fix_hint`. Those
last two are the adapter's own sentences and name the host config files it
looked at, so the home prefix in them is folded to `~` under the same
`expose_host_paths` flag that governs the reference fields below. It is
the same `verify()` call over the same registry and the same `InstallEnv` that
`o2b install --check` makes, so connector health has one implementation rather
than two that can drift.

Two things this view states rather than hides. It may ask host CLIs: two of the
registered targets declare a host probe (`codex mcp list`, `copilot mcp list`),
so a worst-case call adds two subprocess round trips, each bounded by the same
ten-second deadline `--check` uses, and a probe that could not run renders its
named reason instead of an assumed `ok`. And an unresolved vault is refused by
name with the sentence `o2b install --check` gives, because `verify()` reads
the per-vault sidecar manifest and an unset vault would otherwise report every
target as not-installed off a path that does not exist.

**Paths.** The project registry is keyed on absolute host paths, and an MCP
response lands in model context, so `project_ref` and `vault_ref` follow the
same `expose_host_paths` contract `vault_path` obeys: an opaque, stable
`vault://<hex>` reference by default, the raw path when the operator sets the
flag. A config that cannot be read renders `{ "error": "..." }` in the field
rather than degrading to the path the reference exists to hide. That reason is
path-safe: it does not name the config file either, because the file lives
under the operator's home and this is the field that exists to keep host paths
out of model context. `second_brain_status` and `vault_health` name it, from
fields whose contract is to name it.

**The brain store in `second_brain_status`.** The tool's fields keep their
order (`config_path`, `config_exists`, `config_keys`, `config`, `vault_path`,
`vault_exists`, then the `vault`, `brain` and `search` blocks when present),
and a `store` object always comes last. It answers where the brain store is
and how far this machine has got with it, so no agent needs a store path by
heart:

| Field | Meaning |
| --- | --- |
| `root` | `{ path, origin, exists }`: the store root and the setting that put it there (`env`, `config` or `default`). |
| `initialized` | Whether a partition carries the store identity, so the store exists. |
| `store_id` | The store id, or `null` before `o2b store init`. |
| `partitions` | One `{ name, path, held, exists }` per partition (`shared`, `private`). |
| `partitions_held` | The names of the partitions this machine holds. |
| `device_state_dir` | `{ scope, path, origin, exists }`: the device-local state directory of this store (`scope: "store"`), or the directory that will hold it before the store exists (`scope: "all-stores"`). |
| `device_id` | The device id this machine writes its shards under, or `null` when none is set. |
| `dual_write_enabled` | Whether the `store_dual_write` trial is on. |
| `index` | `{ exists, records_indexed, shards_read, last_catch_up_at }`: how far the vault's search index has caught up with the store; `last_catch_up_at` is the last catch-up that read new records. `null` when the vault is not there. |
| `migration` | `{ available, legacy_tree_present, store_exists, switched, next_commands, error? }`: a migration is available while the vault still holds the legacy `Brain/` tree and the store holds no `device-switched` record of this device. `next_commands` names what to run, in order (`o2b store init` first when no store exists, then `o2b brain migrate-store --dry-run`); `store_exists` is `null` and `error` says why when the store cannot be read. `o2b brain doctor` reports the same answer. |
| `error` | Why the store cannot be used as configured (a root inside the vault, a corrupt `store.json`, partitions of two stores), or `null`. |

The paths are reported as they resolve, like `config_path` and
`search.index_path` in the same tool. A machine config that cannot be read
turns the whole block into `{ "error": "..." }`; the call itself still
answers. `o2b store path` prints the same locations on the command line, and
`o2b status --json` carries the same `store` object.

## Resources

The server also exposes a `resources` capability for hosts that prefer
pull-style access (no tool call, no arguments). Three concrete URIs
come back from `resources/list`:

- `o2b://preferences/active` — body of `Brain/active.md`, the auto-
  generated digest of confirmed + quarantined preferences plus the
  last three retired entries. Auto-regenerated on first read if the
  file does not exist yet.
- `o2b://lessons` — body of `Brain/lessons.md`, the auto-generated,
  signed and recency-scored lessons corpus that unifies preferences and
  dead-ends into corroboration-tiered lessons (`preferred` / `tentative`
  / `contested` / `avoid`). Auto-regenerated on first read if the file
  does not exist yet. The SessionStart / PostCompact hook injects it
  alongside `active.md`.
- `o2b://digest/latest` — same body as `brain_brief` `view="digest"`
  in its default (24h) Markdown window.
- `o2b://status` — Brain operational snapshot: counts (inbox /
  preferences by status / retired / log_days / snapshots), last
  `dream` and `apply-evidence` timestamps, and a sanity flag for
  signals awaiting `dream`. Same data the `second_brain_status`
  tool returns under its `brain` field, rendered as markdown.

Five templated URIs come back from `resources/templates/list`:

- `o2b://preference/{id}` — body of `pref-{id}.md`, with fallback to
  `ret-{id}.md` when the active copy is gone. Accepts the bare slug
  (`my-rule`) or the prefixed form (`pref-my-rule` / `ret-my-rule`).
- `o2b://rule-topic/{slug}` — synthesised markdown of every signal, the
  current preference (or retired), the most recent log entries, and a
  deterministic **Strongest objection** steelman against the current
  preference (a retired/quarantined rule, a recorded negative
  counter-signal, or an unconfirmed-trial caveat) for the rule-topic
  slug. The old name `o2b://topic/{slug}` answers the same for one minor
  version; a value that is a topic id goes to `o2b://topic/{id}`.
- `o2b://topic/{id}` — one topic (see [topics.md](topics.md)) by its id,
  as the page the human view renders for it. Below local reach a private
  topic answers as an absent one.
- `o2b://log/{date}` — body of `Brain/log/<date>.md` (date is
  `YYYY-MM-DD`).
- `o2b://backlinks/{id}` — inbound references to the given Brain
  artifact id, rendered as a count plus a list grouped by source
  kind. Same data as the `brain_backlinks` tool.

`resources/read` accepts both shapes uniformly and returns
`text/markdown` content. Malformed slug/date arguments produce
`INVALID_PARAMS`; missing files produce a tool-level error envelope
with a `not found` message — same shape as `brain_query`'s
`BrainNotFoundError`.

Stored-record bodies delivered at remote reach arrive inside an
`untrusted_source` fence naming the record's derived provenance; at local
reach every field is byte-identical to the pre-wave shape. Withheld rows
gain no fence and no count. Log and event bodies are the stated
delivery-shaping boundary and stay verbatim.

## Run from the CLI

```bash
scripts/o2b mcp --vault /path/to/vault
scripts/o2b-mcp --vault /path/to/vault
```

`o2b-mcp` is a console-script alias for `o2b mcp`; it injects the `mcp`
subcommand and forwards every flag verbatim.

Optional flags:

- `--config PATH` — override the Open Second Brain config file location.
- `--repo PATH` — repository root used for plugin manifest checks.
- `--scope full|writer` — choose the full server or the always-loaded writer subset.
- `--writer-only` — alias for `--scope writer`.
- `--read-only` - refuse every call that writes, whoever makes it (see [A server that only reads](#a-server-that-only-reads)).
- `--tool-profile full|writer|catalog|recall|minimal|working` — a named scope-plus-window bundle (see "Tool-surface profiles" below).
- `--host-target <runtime>` — name the runtime that launched this server, so the capability report can cite that host's published tool ceiling. Install adapters write it into the registration they generate; an unrecognised value exits `2` naming the known ids. It also stands in for `--harness` when that option is absent, and changes nothing else.
- `--harness <id>` — name the harness this server runs under (since v1.70.0), from the closed list under "Tool ceilings, `--host-target`, and the tool-profile ladder" in [`cli-reference.md`](cli-reference.md). It selects which `Brain/standing-rules/harness/<id>.md` file `brain_context` renders (see "Scoped operator rules" in [`how-it-works.md`](how-it-works.md)); the Claude Code plugin passes `--harness claude-code` and the Hermes plugin `--harness hermes`. An unrecognised value exits `2` naming the accepted ids. No tool argument names the harness.
- `--probe` — start an in-process handshake and print whether the server can advertise tools, then exit.
- `--transport stdio|http` — choose stdio (default) or Streamable HTTP.
- `--host HOST` — HTTP bind host (default `127.0.0.1`).
- `--port PORT` — HTTP bind port (default `0`, choose an available port).
- `--api-key KEY` — optional on the loopback default, REQUIRED when `--host` names a non-loopback interface; accepted as `Authorization: Bearer KEY` or `X-API-Key: KEY` on every request. A flag is visible in every process listing on the host, so prefer the environment: `OPEN_SECOND_BRAIN_MCP_API_KEY` supplies the same key (the flag wins when both are set).
- `--json` — with `--probe`, print a machine-readable capability report.
- `--allow-tool NAME` — expose only named tools from the static scope. Repeatable.
- `--disable-tool NAME` — withhold named tools from the static scope. Repeatable.
- `--max-tools N` — expose only the first N non-diagnostic tools from the static scope.

The stdio server logs its banner to `stderr` and only writes JSON-RPC frames to
`stdout`, so it is safe to use as a subprocess in any MCP client. HTTP refuses
to start when `--host` is not loopback and neither a key (`--api-key` or
`OPEN_SECOND_BRAIN_MCP_API_KEY`) nor a non-empty agent-token map is present;
with a key
configured it checks that key on every request using a generic constant-time
comparison, and returns the same `401 Unauthorized` body for a
missing or wrong key. JSON responses are the default; clients that send
`Accept: text/event-stream` receive a single SSE `message` event for the same
JSON-RPC response — one event, then the connection closes, which is why a
progress token sent over HTTP is refused by name rather than honoured (see
"Progress notifications" above).

Since 1.79.0 the HTTP transport also answers per-agent credentials. `o2b mcp
token mint` (or `o2b bootstrap --token`) mints a named token per agent into
the vault's hash-at-rest store (`.open-second-brain/secrets/mcp-tokens.json`;
only a sha-256 hash and a non-secret prefix are stored, the material is shown
exactly once). Both, and `limit` and `rotate`, are
[the owner's commands](cli-reference.md#the-owners-commands): outside your own
terminal, in a setup script for example, add `--as-owner`. The mint refuses a placeholder agent name - one the identity
layer treats as absent, a harness's own name among them - with exit 2, the
refusal `o2b bootstrap --token` gives. A token minted under such a name before
the refusal existed keeps authenticating: `o2b mcp token list` flags it and
`o2b brain doctor` reports it as `mcp-token-placeholder-agent`. The writes that
record their caller's agent from the credential (`brain_feedback`,
`brain_apply_evidence`, `brain_note`, `brain_expire`, `brain_ingest_source`,
the log operations of `brain_write_batch`, `brain_board`, `brain_pulse`) record
a token's holder under the name the token was minted for, whatever `agent`
argument it passes; other tools that take an `agent` argument still record
that argument or the configured agent. A request whose `Authorization: Bearer` or `X-API-Key`
credential matches a stored token authenticates as that token's agent for
that one request - identity threads as a request parameter, never as server
state, so concurrent callers with different tokens never observe each other's
identity. The token map is consulted before the shared key; the shared key
keeps authenticating with the process's configured agent name; and a revoked
or unknown token gets the same generic `401` body as a missing credential, so
no oracle distinguishes them. Rotation lands on the next request with no
server restart and keeps the PREVIOUS material authenticating for a
ten-minute placement window (`ROTATION_GRACE_MS` in the token store) so the
caller holding it does not fail while the new one is being placed; after the
window the old material dies on its own, with no revoke. Revocation itself
stays immediate. Both are read per request behind a cache keyed by the file's
stat, which re-reads the file while that stat is younger than two seconds
(an edit in place inside one tick of the volume's clock keeps it); the shared
key keeps its launch-time capture. The gate
`mcp_tokens_required` (device config key or
`OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED`, default `false`) makes the endpoint
refuse credential-less requests whenever the token map holds a token, a
revoked or an ended one included: a server that requires tokens keeps
requiring one after the last token is revoked; with
the key absent every credential-less posture - loopback keyless, non-loopback
keyed - is unchanged, and one corner tightens everywhere: a presented
credential that matches neither the token map nor the shared key is refused
with the same generic `401` instead of degrading to anonymous, so a stale or
forged bearer can never ride the keyless loopback posture. stdio identity
stays config-derived (one caller per
process that already owns the process tree). A token carries identity, and
a limit when it has one (see [Limited tokens](#limited-tokens)), never
reach: tool profiles and the reach ceiling still bind every caller
regardless of credential.

That boundary extends to `o2b bootstrap --token`: the registration bootstrap
writes is the stdio payload above (`o2b mcp --vault ...`), which presents no
credential, so the bootstrapped harness keeps its config-derived identity
and the minted token changes nothing for it. The material authenticates
HTTP MCP clients an operator configures by hand (`Authorization: Bearer` or
`X-API-Key`), and the Hermes memory provider when it is pointed at a shared
server (see "One shared brain server" in
[`install/hermes.md`](../install/hermes.md)) - the bootstrap output says the
same beside every mint, and
`o2b bootstrap --remove <target>` tears a provision down again (adapter
uninstall, token revoked, receipt entry dropped).

### Limited tokens

A token may carry a limit: what it may do, and until when.

```bash
o2b mcp token mint --agent reviewer --access read --expires 30d
o2b mcp token limit --name mcp_token_reviewer --access read --expires never
o2b mcp token limit --name mcp_token_reviewer --access write --expires never
```

`--access` is `read` or `write`. `--expires` is a number of days (`30d`) or
hours (`12h`) from now, an ISO instant with its zone, or `never`. `limit`
changes a token that exists; the part that is not named stays. `--access write --expires never` takes every limit away. A token
without a limit has full access and no end, as every token minted by an
earlier release has. `rotate` keeps the limit, `list` shows it. An ended
token gets a new end with `limit`; a revoked token stays revoked.

**A limit needs `mcp_tokens_required: true`.** Without that setting a server
on the loopback address that has no shared key also serves a request without
a credential, so the holder of a limited token would only have to leave it
out. `mint` and `limit` refuse to set a limit while the setting is off, and
`list` says so beside a token that has one. A server on the loopback address
without a shared key that starts with the setting off warns when a token that
is not revoked has a limit. The server reads the setting when it starts, so
restart it after a change.

**An end.** From its end on, a token gets the same `401` as an unknown or a
revoked one.

**Read access.** Every tool call passes one check before anything else sees
it:

- A tool that only reads runs, unless the call names an argument that asks it
  for a record, whatever its value, `false` included (`receipt` and
  `telemetry` of `brain_context_pack` and `brain_pre_compress_pack`,
  `telemetry` of `brain_query`). A tool that can also write runs only for the
  operations that are declared as reading, and not when the call names an
  argument that writes, again whatever its value (`triggers` of
  `brain_deep_synthesis` and `brain_idea_discovery`, `reinforce` of
  `brain_search`, `operations` of `brain_pinned_context`). Everything else is
  refused, and a tool or an operation the check does not know counts as
  writing.
- The refusal carries the code `token_read_only` and names the tool and,
  where the call names one, the operation. A retry gets the same answer
  until the limit of the token is changed.
- A call that runs changes no page, no record and no setting; caches that any
  reader fills, such as the search index, may still fill. It leaves no usage
  record either, and it never starts the nightly pass. Resources are answered
  too, and a digest that has no file yet is rendered without making one. While
  the configuration of the machine holds no installation secret, `vault_path`
  says so instead of naming the vault, until a call that may write asks for
  it. The one exception is the count of paid calls to a decision model,
  because the daily spending limit rests on it; on a machine without a
  device id that count makes one.
- Some calls that mostly read are refused because they may write as well,
  among them `brain_doctor`, `brain_board`, `brain_dream` and the views
  `morning`, `daily`, `weekly`, `digest` and `operator` of `brain_brief`.

**A change takes hold at the next request**, also on a connection that is
already open. A call that already runs is not cut off.

**What a limit does not cover.** It binds the holder of a token over HTTP. It
is no boundary for a stdio server, for the shared process or for the shared
key: whoever starts those already acts as the user of this machine. Nor does
it bind a program with a shell of this user, an agent on this machine
included. `o2b mcp token` refuses to give an agent's call a token or to lift
a limit, but that holds a mistake, not a program that means to pass as you.

**Older releases.** While any token of the file has a limit, or had one and
was revoked, the file is written in a new version of its format. A release
that does not know limits refuses such a file as a whole: it serves none of
its tokens, and cannot revoke in it, rather than take a limited token for a
full one. An older release can still widen access in these cases:

- An older release runs the rollback of a store migration itself. It carries
  revocations over, not limits.
- A server runs with `mcp_tokens_required` off, on the loopback address.
- An older copy of the file, from before the limit, is restored or synced
  over the current one.
- The limit was written by hand into a file of the old version.

### A server that only reads

```bash
o2b mcp --read-only
OPEN_SECOND_BRAIN_MCP_READ_ONLY=1 o2b mcp
```

Either one is enough, and neither undoes the other. Any value of the variable
but an empty one, `0` and `false` counts as yes. To set a host up this way use
`o2b install --target <host> --read-only` (see "A host that may only read" in
[`cli-reference.md`](cli-reference.md)).

- **What it answers.** Searches and reads, under the same rule as a token with
  [read access](#limited-tokens). `tools/list` holds the tools that have at
  least one form that reads; `second_brain_capabilities` names the others as
  withheld, with the reason. The rule for one call is the same as there, so a
  listed tool may still refuse an operation or an argument that writes.
- **What it refuses.** Every other call, a call of a tool it does not list
  included, with the code `server_read_only`, the tool and, where the call
  names one, the operation. The answer to `initialize` says that the server
  only reads and that a retry gets the same refusal. That sentence stands first,
  because some hosts cut the instructions at their end: before the identity
  line, the purpose of the vault and the rules of the pulse board, whose places
  in the text move by its length. So it is for a token that may only read, and
  every other caller gets the instructions without it.
- **What it does not start.** No refresh of the vault, no upgrade and no
  nightly pass, and it records no use of a search result. It still parks an
  answer that is over the budget, and fills the caches a read fills, such as
  the search index, and adds to the count of paid calls to a decision model.
- **Every way in.** It holds over stdio, over HTTP, where a token that may
  write writes nothing either, for one connection of the shared process, and
  for `o2b tool-call` when the variable is set.
- **With the writer server.** `--read-only` with `--writer-only` or `--scope
  writer` exits 2. Under the variable a writer server starts, lists the tools
  that have a form that reads (`brain_context`,
  `brain_pinned_context` and `brain_pulse`) and refuses the rest. `--tool-profile
  dream-executor` refuses the flag and the variable with exit 2.

This keeps a well-meant agent from writing. It does not hold a hostile one that
has a shell: such an agent can start another server, run `o2b` or edit files.
What the hooks of a host record of a session is separate and goes on.

### The HTTP server in the background

`o2b mcp http` runs the HTTP server as a service of your own user, detached
from the terminal:

```bash
o2b mcp http start --port 7900
o2b mcp http status
o2b mcp http logs --lines 100 --follow
o2b mcp http restart
o2b mcp http stop
```

It works on Linux with a systemd user manager and on macOS with launchd.
Elsewhere, on Windows among them, every verb exits 2 and names the
foreground command, `o2b mcp --transport http --port <port>`.

- **`start`** takes `--host`, `--port` (default 7858), `--vault`,
  `--config`, `--repo`, `--scope`, `--writer-only`, `--read-only`,
  `--tool-profile`, `--allow-tool`, `--disable-tool` and `--max-tools`. It waits until the
  server listens and prints its process id and address. When the server ends
  before that, `start` prints the last line it wrote and exits 1. A server
  that neither listens nor can be stopped is named with its process id, and
  `o2b mcp http stop` ends it. While one runs, a second `start` starts
  nothing, names the running server and exits 1.
- **`stop`** asks the server to end and waits. Requests in flight finish, up
  to the drain deadline (see [Shutdown and
  draining](#shutdown-and-draining-since-v1500)); five seconds after it the
  end is forced. Work the server started in the background, such as a reindex
  or the nightly pass, goes on, as it does after a server in a terminal. It
  exits 1 when none ran.
- **`restart`** stops the server and starts the `o2b` command installed now,
  with the arguments, folder and variables of the first start. What can be
  known in advance is checked first: the installed command, the folder, the
  arguments, the configuration and that its files can be written. When one of
  them refuses the new start, the running server is left alone. A start that fails later, on a taken port for
  example, leaves no server; the settings are kept, and the next `restart`
  uses them.
- **`status`** shows the process id, the address, the running and the
  installed version, and `restart needed` when the two differ. A server that
  runs but has not said that it listens, or whose files are gone, is shown
  with its process id alone,
  and `stop` ends it; a start takes up to a minute, so end it only when it
  stays so. After a crash it says how the server ended. `--json`
  prints the same as one object. It
  exits 0 whether or not a server runs, and does not list a server started in
  a terminal. `o2b doctor` shows the same as `network_mcp`.
- **`logs`** prints the last 50 lines by default.

**It starts only by this command.** Nothing brings the server up at a login, a boot, after
a crash or after an update, and no command restarts it for you. On Linux it
ends with your last login session unless lingering is on
(`loginctl enable-linger`); `start` says so.

**It holds no secret.** `--api-key` and `OPEN_SECOND_BRAIN_MCP_API_KEY` are
refused, because the key would lie in the definition of the service. Clients
use tokens (`o2b mcp token mint`). The environment of your shell is not
handed on, apart from the variables that say where things lie, `PATH`,
`O2B_MCP_DRAIN_MS`, `OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED`,
`OPEN_SECOND_BRAIN_MCP_READ_ONLY` and `OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE`. `start` refuses one of them that holds a
control character. Of `PATH` the absolute folders are used, after the folder
of the runtime and before the system's, so the server finds the programs your
shell finds. Put every other setting into the configuration file. The environment of the service manager itself still
reaches the server.

**An update.** A server that runs keeps its version until you restart it. The
service runs the installed `o2b` command, not a versioned folder; a command
inside a plugin or package runner cache is refused, since an update empties
it (`o2b install-cli` installs one that stays).

**What it leaves.** `~/.local/state/open-second-brain/mcp-http/` (below
`XDG_STATE_HOME` when that is set) holds `server.json` and `start.json` (what
the server was started with) while the server runs, and on macOS the
definition of the agent and `server.log`. `stop` removes all but the log.
After a failed `restart`, `start.json` stays for the next one.
`o2b uninstall --apply-local` stops the server and removes the folder. On Linux the log is in the user journal, which keeps its own time.

## Shutdown and draining (since v1.50.0)

Neither transport could stop without cutting a request in half. The HTTP
handle's `close` was `server.close()` and nothing else — it stops the
listener and returns, while the promise the request callback returns was
floated, so a `tools/call` in flight was answered with a dead socket. The
stdio loop had no shutdown path at all: a SIGTERM took the default
disposition and killed the process mid-dispatch with no frame written.

`SIGINT` and `SIGTERM` now drain. The sequence is the same on both
transports:

1. stop accepting NEW work;
2. wait for the requests already begun, to a bounded deadline;
3. close the transport;
4. exit **130** (SIGINT) or **143** (SIGTERM).

**The deadline is 10 000 ms**, overridable with `O2B_MCP_DRAIN_MS` (a
non-negative number of milliseconds). A value that is not one THROWS rather
than falling back: an operator who set the variable did so to change the
behaviour, and quietly using ten seconds because they typed `10s` is the
misleading quiet the drain exists to remove.

A drain that hits its deadline still exits, and the requests it gave up on
are NAMED on stderr first, each with how long it had been open, plus the
variable that lengthens the wait — a shutdown that silently truncates a tool
call is indistinguishable from a crash to whoever was waiting on it.

**The `exit` hooks still run.** This is why the signal handler calls
`process.exit(128 + signo)` instead of re-raising, which is what every
foreground CLI verb does. Two `process.on("exit")` hooks have to run after
the transport closes — the search store synchronously checkpoints the WAL of
every open writer, and the sync lockfile unlinks every held lock — and the
default disposition for a terminating signal runs neither, because the
process dies by signal and no `exit` event is emitted. Exiting reports the
same thing to the shell AND emits `exit`, which is why the drain has to
complete before the exit rather than beside it.

A SECOND signal is not intercepted and falls through to the default
handler, so an operator who decides the drain is taking too long is never
trapped by it.

**What each transport does while draining:**

| | HTTP | stdio |
| --- | --- | --- |
| new work | answered `503` with `Retry-After: 1` and `Connection: close` — a code a client retries, not a protocol error | the next line is left unread; the loop stops cleanly at a request boundary rather than half-serving the shutdown |
| the listener | deliberately stays up until the drain finishes, so a supervisor can watch | — |
| in-flight | tracked from the first header to the response's `close` event, so a request is not counted as finished while its bytes are still queued | tracked from acceptance — a write parked behind in-flight reads included — across the dispatch AND the response write, so a drain waits for queued work it cannot see running yet |

`GET /health` gains a third field and is **never refused during a drain** — a
shutdown a supervisor cannot observe is a shutdown it will report as a
crash:

```json
{ "status": "draining", "transport": "http", "in_flight": 2 }
```

`status` is `ok` while serving and `draining` once a drain has started;
`in_flight` says how much of the wait is left. The probe is not counted as
in-flight work itself: counting it would make the number a supervisor reads
include the act of reading it, and a probe arriving as the last request
finishes would restart the wait it was checking on. A request that arrives
after the drain started is not counted either — it is refused, never
dispatched, and counting it would let a client retrying in a tight loop hold
the shutdown open for its whole deadline over work the server had already
declined.

## Background faults (since v1.65.0)

A promise rejection nobody awaited used to end the server: no process-level
fault handler was registered, so the runtime default ended the process and one
stray rejection anywhere in core took the whole tool surface down
mid-session, with no line on stderr that named it.

`o2b mcp` now installs a fault guard on both served transports (stdio and
`--transport http`), before the background vault refresh and before the
transport starts, and releases it when the server stops, so the CLI's own
top-level error handling applies again once it has:

- **An unhandled rejection is survived.** It is logged on stderr by name -
  `[mcp] unhandled_rejection #N: <reason> (server keeps serving)` plus the
  first stack frame, and a non-Error reason is named as
  `non-error reason: <value>` - counted, and the server goes on answering.
  Each line is redacted before it is written, so a credential in an error
  message (a token, or a password in a URL) does not reach the host's log.
- **The log is rate-limited, the count is not.** Five full lines per 60
  seconds, then one summary line (`[mcp] unhandled_rejection: N more
  suppressed in the last 60000ms`). The summary is printed when the window
  ends, or when the server stops first, so a suppressed count is never
  lost; past the window the next rejection is logged in full again. A loop
  that rejects on every request therefore cannot fill the log, and the
  count still says how often it happened.
- **An uncaught exception exits 70.** It is logged by name -
  `[mcp] uncaught_exception: <reason>; exiting 70 so the exit hooks
  checkpoint the index and release locks` plus the first stack frame - and
  the process exits through `process.exit(70)`. A second exception thrown
  while the process is already exiting goes straight to the exit, without
  another line. A thrown exception
  leaves the process in a state nothing measured, so continuing to serve
  from it would answer requests from unknown state. Exiting rather than
  dying keeps the two `exit` hooks described under "Shutdown and draining":
  the search store checkpoints its WAL and the sync lockfile releases every
  held lock.
- **No drain on an exception.** A drain keeps serving the requests already
  begun, which is exactly the unknown state the exit is there to leave. The
  drain stays the answer to a signal, where the process is healthy and was
  asked to stop.
- **A closed stderr does not turn the guard into the crash:** the write is
  dropped and the fault is still counted.

`GET /health` on the HTTP transport carries the counts beside the drain
fields:

```json
{
  "status": "ok",
  "transport": "http",
  "in_flight": 0,
  "faults": { "unhandled_rejection": 3, "uncaught_exception": 0, "last_fault_at": "2026-10-01T03:12:40.000Z" }
}
```

`last_fault_at` is `null` before any fault. A supervisor can see a server
that is surviving rejections before an operator reads its log.

What happens after an exit 70 depends on the client. The Hermes bridge
restarts the server once; Claude Code and Codex do not restart it, and the
tools stay unavailable until the session reconnects the server. The guard is
installed only on the served transports: `o2b mcp --probe` and every other
`o2b` verb keep the runtime's default behaviour.

## The outdated-server refusal (`server_outdated`)

An agent session keeps its `o2b mcp` server for as long as the host
process runs. After an update or a rollback that server still runs the
code it started with, so before every tool whose kind is not `read` it
asks whether that code is still the version installed for its working
folder, and refuses the call when it is not:

```text
brain_note: refused (server_outdated). Open Second Brain 2.3.2 is installed, but this server still runs 2.3.1, the version it started with. Nothing was written: restart the agent session so it starts the installed Open Second Brain.
```

- **What it compares.** At its start the server records its own code root
  and its working folder (the folder `o2b mcp` was started in). In a
  Claude Code plugin cache
  (`~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`) the
  installed version is read from the host's install record
  (`~/.claude/plugins/installed_plugins.json` of the same Claude Code
  home), checked in full: the record must be the user's own regular file
  that others cannot write, and an entry counts only when it names a
  version folder of that plugin or the server's own folder. The entry
  that applies is the `project` or `local` entry of the working folder or
  its nearest parent, else the `user` entry. The server is outdated when
  that entry names another version folder (an update, or a rollback),
  when its own folder was replaced in place by another version, or, with
  no usable record, when its own folder is gone while a version folder
  exists. For a checkout, a marketplace clone or a registry package the
  `package.json` at the code's root decides, as before.
- **Every host.** A server another host starts through the launcher on
  PATH (Codex and the adapter hosts) runs from a cache folder and is
  judged by that cache's record with its own working folder; one that
  runs from a checkout or a registry package is judged by its
  `package.json`. The OpenClaw bundle runs inside its own process and is
  not judged.
- **A checkout whose shipped source files moved.** At its start the server
  also remembers the paths under `src/` and `hooks/` listed in
  `package-files.txt` at its code root, ignoring lines that start with `#`
  or `?`. At the look before a write it reads that list again and refuses
  the next write when a remembered path is gone from it, with the same
  refusal, the mark and the reason that source files of the checkout were
  removed or moved.
  Added paths, the size lines, the order of lines and paths outside `src/`
  and `hooks/` do not count. A list that cannot be read, because it is
  missing, a link, above 1 MiB, missing either size-ceiling line (a
  truncated list) or was not remembered at the start, counts as
  unchanged. A read tool is never refused for this reason: a read that
  loads a moved file lazily can fail with a load error until the session
  restarts.
- **What cannot be read is never a refusal.** No usable record or no entry
  that applies while the server's own folder is in place, an own folder
  gone with no version folder, a root of another shape under a plugin
  cache, or a `package.json` that cannot be read: the server writes, and
  looks again a minute later.
- **How often.** The look runs at most once a minute and reads one record
  of a few kilobytes and a few folders. A read tool is never refused, but
  the day's dream check, which may start a worker that writes, asks first,
  so an outdated server starts no dream pass.
- **For good.** Once refused, the server refuses every later write tool
  until its process ends, even when the record later names its folder
  again. A reconnect of the servers or a resume inside the same host
  process starts the same old code again; only a new host process runs the
  installed version (see [`updating.md`](updating.md)).
- **The way to the owner meanwhile.** Since 2.3.1 a refusal for a version
  on Linux and macOS ends, after the restart advice, with the one route
  that still reaches the pulse board from that session: the installed
  version's own `scripts/o2b`, named by its full path from the verdict
  (the installed cache folder, or the checkout updated in place), whatever
  PATH leads to, run as the shell bridge from the project folder:

  ```text
  Until then, questions, approvals and actions for the owner can still go on the pulse board: from the project folder run "<installed folder>/scripts/o2b" tool-call brain_pulse --tool-arg op=write --tool-arg 'changes=[...]' in this session's shell.
  ```

  On Windows the sentence names no command line: `o2b tool-call` takes
  the changes only as an inline JSON argument, and its quoting through
  PowerShell or cmd.exe was never run on Windows. It says instead that the
  restart is what lets the session write the pulse board again, and points
  here. From the command line the bridge is the installed folder's
  `scripts\o2b.cmd` with `tool-call brain_pulse --tool-arg op=write
  --tool-arg changes=<JSON array>`, run from the project folder; the JSON
  must reach the program as one argument, with the quoting of the shell in
  use. That form was not verified on Windows.
  The sentence is left out when that folder holds no such script. An
  outdated server refuses `brain_pulse`, reads included, since the tool is
  declared `kind: "write"`.
- **Counted on the pages.** A server `o2b mcp` started keeps one mark
  (`pulse/outdated-servers/<pid>.json` in the device-local state of the
  store it serves: its pid, its process start identity, the version it
  runs, the installed one and the time, and for the web page the name its
  client gave in the MCP handshake, the board's name of the project of its
  working folder (none for a project at the home folder, whose name is the
  user's), that folder's last part (`~` for the home folder) and
  when its process started) while it refuses for a version,
  written again at a refused call when it is missing or names another
  session of the same shared process, so it names the session refused last;
  the bridge's
  short-lived server keeps none. The watch service at each check and each
  Markdown page build count the marks whose process still lives with the
  same start identity (one whose identity is unknown, none recorded or
  none readable now, for at most a day) and remove the others, and both
  pages, the Markdown page and the web page, show one line in English
  while the count is above zero, naming servers,
  never sessions. A check is limited: its deadline, about two seconds,
  starts before it touches the folder; it reads the folder entry by entry
  through a directory iterator, judges at most 1024 entries, in the order
  the folder gives them, and keeps nothing between checks; it reads a mark
  only as a regular file of at most 4 KiB that is no link, opened without
  waiting; and it asks a process start identity, each within half a
  second, only while the deadline leaves room for one more. A live mark
  it had no time to judge counts as one of unknown identity (for a day
  from its time) and stays. The count is exact only when the check read
  the whole folder within 1024 entries, judged every mark and met no
  deadline, and zero is exact only for a folder that is confirmed absent
  within the deadline; any other error opening or reading the folder, or
  a read that ends past the deadline, makes it incomplete. Then the line
  says "At least" before the number, and at zero it says that the check
  could not be completed and the count is unknown. A known limitation:
  Bun lists every name of the folder in one pass when the iterator first
  reads, so a folder of very many entries costs memory and time before
  the cap applies; the cap limits what a check reads and judges, and is
  no bound on that listing. The folder is this machine's own state, which
  only Open Second Brain writes. The count trusts whoever can
  write this machine's own state folder: a process of the same user can
  write a mark that names any live process, and the line counts it while
  that process lives. Servers of 2.3.0 and earlier leave no mark, and a
  watch service of 2.3.0 counts none until it is replaced (`o2b update`
  restarts it through its unit; one a session started is left for the
  owner to stop, and the next session start starts the current one).

The same refusal covers a server that started on a machine still on the
legacy `Brain/` tree after that machine moved into the brain store. That
refusal for the layout keeps its own text: it names no way to the board
and leaves no mark, so the pages do not count it.

## Shared server (behind `OPEN_SECOND_BRAIN_SHARED_SERVER`, off by default)

Without the switch every MCP session runs its own `o2b mcp` process, two
per session where the host registers the writer split. With
`OPEN_SECOND_BRAIN_SHARED_SERVER=on` in the environment the host starts
its servers with, a stdio `o2b mcp` is served by one shared process per OS
user, code root, installed version and machine config instead. Host
configurations do not change: hosts keep calling `scripts/o2b mcp ...`.
It works on Linux, macOS and Windows; an install without the forwarder
binary for its platform keeps a process per session. The release package
carries the binary for Linux and macOS (x64 and arm64) and Windows (x64); a
checkout builds its own with `native/forward/build.sh`.

The switch takes `on`, `1`, `true` or `yes`, and `off`, `0`, `false` or
`no`, in any letter case, with spaces or tabs around the word. Any other
value counts as absent. An absent switch means the default, which is off.
`mcp_shared_server: off` in the machine config (the same words) turns
sharing off for every host of the machine, also for one started from a
desktop, which sees no variable of a shell; the variable goes before it, and
the setting turns nothing on. While the default is off, only a variable that
says on shares, so the setting changes nothing yet: take the variable away to
stop sharing. The forwarder, the watch service and
`o2b doctor` read it. A machine config that cannot be read counts as off.
An install from the package registry (`bin/o2b.js`, `bin/o2b-mcp.js`)
follows the same rule: it becomes the forwarder in the same process, or runs
it as a child where the runtime cannot replace itself. `o2b mcp http serve`
never shares.

### The forwarder

`scripts/o2b` (and `scripts/o2b-mcp`) run the native forwarder
`native/forward/bin/<platform>/o2b-forward` (source
`native/forward/o2b-forward.c`, standard C and POSIX only; on Windows
`native/forward/bin/win32-x64/o2b-forward.exe` from `o2b-forward-win.c`; both
share `forward-core.h`) in place of a
Bun server when the switch is on, the verb is a stdio `mcp` server (not
`token`, `shared`, `http`, `--transport http`, `--probe` or `--help`) and the binary
for the platform exists. A session that carries
`OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE` runs as a process of its own at
once, and starts no shared process. Otherwise the forwarder:

1. derives the socket from the code root, the installed version (read from
   `package.json`), the machine config file the session reads (the
   `--config` argument made absolute, else `OPEN_SECOND_BRAIN_CONFIG`, else
   `$XDG_CONFIG_HOME/open-second-brain/config.yaml`, else
   `$HOME/.config/open-second-brain/config.yaml`) and `HOME`, so a session
   that names no config and the watch service's unit, which names the one
   the installer read, meet on one socket: the socket is
   `s-<digest>.sock` in `$XDG_RUNTIME_DIR/open-second-brain/`, else in
   `$TMPDIR/open-second-brain-<uid>/` (`/tmp` when `TMPDIR` is unset or
   relative; trailing slashes of either variable make no difference). The
   folder must be a real folder of this user with mode 0700; otherwise the
   session runs as a process of its own;
2. connects; when nothing answers it takes the start lock beside the
   socket, connects again, and otherwise starts
   `o2b mcp shared serve --socket <path>` detached (its own session,
   folder `/`, output to the log beside the socket, the runtime's repeating
   heap timer off, see "Wakeups" below). It learns how that process ended
   when it ends before anybody answers: exit code 2 says that this machine
   cannot share (no lock can be taken in the folder, or no address can be
   made in it), and the session runs
   as a process of its own at once; after exit code 0 or 3 (another process
   serves already, or its place did not come free) and after one end of any
   other kind (an error at its start as well as a kill; the log beside the
   socket has the reason) it starts another one; after a second such end it
   runs a process of its own. When half of the time has passed without an
   answer or an end it starts one more. The whole way to the answer to the
   hello, over every try and every connection, takes at most 5 seconds
   (`O2B_FORWARD_START_MS`). The process
   starts with the session's
   environment less the variables that name one session, its agent or its
   secret (`OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE`,
   `OPEN_SECOND_BRAIN_SESSION_ID`, `CLAUDE_CODE_SESSION_ID`,
   `OPEN_SECOND_BRAIN_SESSION_ROLE`, `OPEN_SECOND_BRAIN_LANE_ID`,
   `OPEN_SECOND_BRAIN_WORK_ID`, `VAULT_AGENT_NAME`; the watch service's
   detached start leaves them out too, and a process started from a shell
   drops them once it is the one that serves), and with no
   descriptor of the forwarder's but its standard three, so the first
   session's identity and the host's pipes stay with that session;
3. sends a hello: protocol number, installed version, code root, the
   launcher's argv, its working folder, its whole environment and what the
   process inherited from its host (see "What a connection gets"), and
   reads one line back. A process that hangs up without an answer, or
   refuses with `draining`, is one
   that is ending: the forwarder connects again, within the bound of
   step 2, and starts the next process when nothing listens any more. A
   hello longer than the 1 MiB the process reads is never sent, since every
   process would hang up on it: the session runs as a process of its own
   at once;
4. copies whole lines both ways, noting each request the session sends
   (a top-level `id`, a JSON number or string, and a top-level `method`;
   nested members and a line that is no JSON object are never taken for
   one) and each answer the server sends.
   When the shared process goes away while the session's input is open
   (a crash, a kill, a drain), every request still in flight is answered
   at once with a JSON-RPC error (`-32603`). The error says that the
   request may have been carried out, in full or in part, and asks to check
   its effect before it is sent again; the forwarder never sends it a
   second time. Half a line from the broken server is dropped, and the
   forwarder reads the switch again: where it says off by now (the setting,
   for a session whose variable says nothing), the session goes on with a
   server of its own. Otherwise it connects again (starting a
   process when needed), replays the session's cached `initialize` and
   `notifications/initialized`, waits up to 10 seconds for the answer to that
   `initialize` and drops it, and goes on. It does so for the first three
   losses; a connection that lasted ten minutes begins the count again. At
   the fourth, when no shared process can be reached, and when
   one welcomes the session and then does not answer the handshake, it
   starts a server of the session's own as its child, replays the same
   lines to it and stays with it, with one line on its standard error
   (`o2b mcp: <reason>; continuing with a server of this session's own`).
   That server is the ordinary server of a session and takes over none of
   the duties of the shared process.
   A process that runs and says nothing is given up as well: while the
   session waits for an answer, the forwarder asks after 5 seconds without a
   word whether the process is there, with a line the process answers whatever its calls
   do. After 25 seconds without any answer the calls in flight get the same
   error, and the session goes on with a server of its own, without another
   try to share. After the end of the session's input it asks nothing more and
   waits for the last answers as long as the process runs;
5. ends when its input ends, after the answers still on their way.

Any failure before the session's first byte is read (no folder, no lock,
no start within the bound, a refused or unanswered hello, a forwarder the
system does not start) replaces the
forwarder with the old command, `bun run <flags> src/cli/main.ts mcp ...`,
with one line on its standard error naming why. A session never fails to
start because of the shared process. The flags keep the files of the folder
a session starts in away from Bun, for the shared process as for a session's
own server (see [Machine-local config](architecture.md#machine-local-config)).

### On Windows

The steps, their limits and their words are the same. What the system makes
different:

- The process listens on a named pipe with a random name. Its address is a
  small file, `s-<digest>.sock` in
  `%LOCALAPPDATA%\open-second-brain\run`, with the pipe's name and a random
  word. The file appears once the pipe listens and goes away when the
  process stops; after a crash it stays until the next start or `o2b update`
  removes it. The folder is made for the user, the administrators and the system
  only, and closed to anybody else again at each start of a process; a folder
  or a pipe that belongs to anybody else is not used.
- Every connection says the word in its first line. A pipe can also be opened
  over the network with the user's own account, the file with the word
  cannot; a first line without it is refused (`door`).
- The locks are `LockFileEx` in place of `flock`, with the same three answers:
  taken, held, not possible here.
- The names of environment variables are compared without regard to letter
  case, and a path is compared in its whole form.
- A pipe cannot be closed in one direction, so a session ends its input with a
  line that holds only the byte 0x04, which no JSON text contains.
- A program cannot be replaced by another one. "A process of its own" is a
  child of the forwarder with the same standard input and output, and it ends
  with the forwarder.
- The shared process starts outside the job of the host. Where the host's job
  lets no process out, a shared process would end with the first host, so the
  session runs a process of its own and says so on its error output: "a shared
  server would end with this host". Which agent programs do that has not been
  tried; `o2b mcp shared status` shows whether your sessions share.

### What a connection gets

The hello's argv is resolved by the same code `o2b mcp` uses, inside the
connection's context, after its `--config`, `--vault` and `--repo` values
are made absolute against the hello's folder. A connection therefore gets
exactly the scope, tool profile, capability window, harness, host target,
vault and working folder a process of its own would have resolved from the
same argv and environment, and nothing more: its own server and tool
table, at local reach (the socket's folder admits only this user, the fact
that makes stdio local). There is no hello field for reach, scope or
identity beyond what the argv and environment say.

Every request runs inside the connection's context
(`src/core/runtime/connection-context.ts`): `callerEnv()` and `callerCwd()`
answer the connection's environment and folder, and the shared process
also routes `process.env` and `process.cwd()` by connection, so the
session, agent and harness variables of one session are never seen by
another session's call. A child process started for a call gets the
connection's environment and folder. Writes of all connections pass one
write gate, one at a time in arrival order, as one process's writes do.
One thread answers every session, so what it waits for without giving the
loop back is bounded: the locks of the stores and files, and the few commands
it still runs that way, share 3 seconds between two turns of the event loop
(`SYNCHRONOUS_STRETCH_MS`; a command started when little of them is left still
gets a second, out of 3 more), and the write gate gives the loop back after each
write. A lock another process keeps longer than that refuses the call that met
it, where a server of a session's own waits 5 seconds, and a program that
needs longer counts as not answering. The search index is waited for 3 seconds
at each statement; a search that meets an index another process holds is
refused. The commands that may take longer (a resolver, codegraph, the history
of a note) run beside the loop with their own limits, and the first search over a
large vault without a store or an index gives the loop back while it builds
one, so it may end with `search timeout after 10000ms` while the build goes on.
A recovery point is packed faster than elsewhere and is about a fifth larger;
the programs that pack it have 15 seconds in all, and past them the operation is
refused before it changes anything, with the advice to run it with the `o2b`
command. What packs without a program has no such limit: the archive itself on
Windows, and the compression where `zstd` is not installed. A stretch stays below 10 seconds with two exceptions: the recovery
point of a brain of more than about a gigabyte, and a dream pass
(`brain_dream`, or `brain_maintenance` with a pass due), which works about 25 ms
on each record it changes, without a break. A pass that changes several hundred
records at once is better run by itself, with `o2b brain dream`.
The start-up maintenance of a session (the background vault refresh,
which also runs the content repairs' start check) runs when a full-scope
connection first lists tools, in that connection's context, as a process
of its own runs it at its start, so every session start counts and reads
its own `O2B_REPAIRS_OFF`; a session that starts while another session's
refresh of the same vault still runs skips its own.
Reads keep each connection's own cap of four in flight and also take one
of the process's eight read slots (`SHARED_READ_CONCURRENCY`, in arrival
order), so N sessions open at most eight SQLite readers at once, not 4N.

The hello is refused, and the session runs as a process of its own, for:

| refusal | when |
|---|---|
| `protocol` | another hello protocol number |
| `version` | another installed version |
| `root` | another code root |
| `config` | another machine config file than the one the process serves (compared as the file each resolves to, so `OPEN_SECOND_BRAIN_CONFIG` set or unset makes no difference when both name the same file) |
| `environment` | a process-wide variable differs from the shared process's (`HOME` except on Windows, where it is a shell's own, `USERPROFILE`, the `XDG_*` data, state, config and cache folders, `APPDATA`, `LOCALAPPDATA`, `OPEN_SECOND_BRAIN_STORE_ROOT`, `OPEN_SECOND_BRAIN_STORE_DUAL_WRITE`, `OPEN_SECOND_BRAIN_SEARCH_DB`, `OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR`, `O2B_DEVICE_ID`, `O2B_INSTALLATION_SECRET`, `VAULT_DIR`, `OPEN_SECOND_BRAIN_VAULT`, `O2B_PLUGIN_ROOT`, `O2B_SKIP_DEP_BOOTSTRAP`, what the runtime itself reads for the whole process: `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY` in either letter case, `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, `TZ`; every `OPEN_SECOND_BRAIN_EMBEDDING_*` and `OPEN_SECOND_BRAIN_SEARCH_RERANK_*`), one of them is a relative path, the session carries `OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE`, or something the process inherited differs or cannot be read. On Linux and macOS that is the umask, the root folder, the groups, the limits on file size, address space, data, processor time, processes, stack and (the hard one) open files, and the confinement; on Linux also the mount, network, user, process, host name and time namespaces, the capabilities, and a system call filter or a ban on new privileges, with which a session never shares; on Windows the logon session, the integrity level, raised rights, and a restricted token or an app container |
| `not_shareable` | the argv asks for HTTP, a probe or the dream executor profile |
| `launch` | `o2b mcp` would refuse the argv; the message is its own |
| `door` | on Windows, a first line without the word of the address |
| `draining` | the process is ending; the forwarder asks the next one instead |
| `malformed` | the first line is not a hello or control request |

### Life cycle and control

The shared process holds an exclusive lock (`flock`) on the `.lock` file beside
its socket while it accepts sessions; ten sessions starting together leave
one process. A start asks the address as well as the lock: when somebody
answers, it exits (code 0), also when the lock file was removed under the
process that serves; when the lock is held and nobody answers, a process is
ending, and the start waits up to 5 seconds for its place (code 3 when it
does not come free). A lock that cannot be taken for another reason (a file
system without locks, a folder that cannot be written) does not count as a
running process: the start says so in the log and exits with code 2.

A process that stops, for idleness, a drain, a signal or a hand-over, first
removes its address (a hand-over moves it to a name of its own), then stops
its watch module, then lets the lock go, and only then waits for what is left:
the calls that still run, and at a hand-over the sessions it has, which it
serves until they end. So the next process serves new sessions at once. Its end touches nothing at the address, which is the next
process's by then. One exception for the watch module is below: a hand-over
because a call hangs.

A call waits for its turn behind the calls of other sessions for at most
60 seconds. Then the process hands over: every waiting call is answered with
an error that says it was not carried out, and never is, and each session
without a running call goes on with the next process. A session kept for a call
that runs is served on, and when another call of it waits for a minute that one
is answered the same way. The call that held the turn is not ended; the process
exits after it.

The process exits by itself after
`mcp_shared_idle_exit_s` seconds with no connection (machine config key,
whole seconds from 1 to 86400, default 600; environment twin
`OPEN_SECOND_BRAIN_MCP_SHARED_IDLE_EXIT_S`), and removes its socket,
unless the watch service's start holds it (below). A signal drains it like
a process of its own (`## Shutdown and draining`).

```text
o2b mcp shared status   [--json] [--config <path>] [--socket <path>]
o2b mcp shared drain    [--config <path>] [--socket <path>]
o2b mcp shared handover [--config <path>] [--socket <path>]
```

`status` names the process's pid, version, config, socket, whether the
watch service's start holds it, whether it handed over, its watch module
and its open connections (scope, harness, folder, whether each is carried
as a descriptor or on the runtime's socket, and the session's stamp: the
hash a writer of that session stamps its records with, never the session
id), and the last five hellos it refused, with their reasons; `drain` stops it accepting, lets every connection finish its
in-flight calls, and exits it (the forwarders then start a new one at
their next request); `handover` stops it accepting new sessions, moves its
socket to a name of its own (`s-<digest>.h<pid>.sock`, where it answers
control requests only and refuses every hello), releases its lock and
stops its watch module, and lets it serve the sessions it has until they
end, then exit and remove that socket: the next session starts the next
process. The log beside the socket (`s-<digest>.log`) has one line per
start, connection, refusal, hand-over and stop, each with its connection
id; it is cut when it passes 4 MiB at a start. `o2b doctor` reports the
mode a session takes, the process (pid, version, sessions, held or not,
watch module on or off), every older process of this install that handed
over and still serves sessions (with the advice that a restart of those
sessions runs the installed version), how many connections were refused with the
last reason, and any socket nothing answers on, with a note where the lock
beside it cannot be asked
(`shared_mcp`; only such a socket fails the check, since the lock, start
lock and log every exit leaves are no fault, and the check leaves no
file). `status`, `drain` and `handover` look for the process of the installed
version; one of an earlier version is found by `o2b update` or with `--socket`, and
`o2b doctor` names it once it handed over.

A session that a process of an older version still serves after an update
handed it over is told so once, at its next session start (a resume, a
clear or a compaction in the same host process): `Open Second Brain <X> is
installed, and this session's MCP server still runs <Y> in a shared
process that handed over after the update: restart the session to run
<X>.` The session start finds the session by its stamp
(`OPEN_SECOND_BRAIN_SESSION_ID`, else the host's session id, the rule a
writer and a hook share), asks the handed-over processes of this install
for their status, and tells the process the session was told (control
request `told`), so a later start says nothing. A session that names no
session id is not told. When the hook's own code is the outdated one, its
own line (`hooks/README.md`, outdated session) is printed instead.

### The watch module

With the switch on, the pulse board's watch
service (`o2b brain pulse watch`, `docs/pulse-web.md`) runs as a module of the
shared process instead of a process of its own. The process it starts takes
what a session must have in common with it from the install's forwarder;
without one it serves no session. It is the same service, event-driven and
writing nothing while idle; only its process changes:

- `o2b brain pulse watch` (the installer's unit, a session start's
  detached start, or a start by hand) becomes the shared process of its
  machine config and holds the module. A process held this way does not
  exit for idleness. When a shared process of that config already runs (a
  session's forwarder started it), the start asks it to hand over and
  takes its place. A detached start (a session start's, or `o2b update`'s
  restart of the watch after a hand-over, where the switch still says on or the installer's unit is there) holds the process as a stand-in (`stand_in` in `status`): the
  unit's or a start by hand takes its place the same way. A held process
  that is no stand-in is the service already running: a second start
  beside it says so and exits 0, as with a service of its own, and never
  hands it over. On a machine where nothing can be shared (exit code 2
  above) the command says so and runs the service by itself. The process stops its watch module before it releases
  its lock, so the start that takes its place finds the store's watch
  free. A stop is a clean end (exit 0); a held process that handed over
  exits 75 after its last session, so its unit starts it again. The
  installer's unit carries the switch from the installer's environment.
- When a call hangs and the process of the watch service lets its sessions go
  (above), it keeps the module until it ends, so the board stays watched and
  its page served: the next process, which a session starts, leaves the module
  to the service, and the unit starts the service again only once this process
  ended. `o2b update` asks such a process of an older version for the module
  and starts the service again for the new one; its session is kept. A start by
  hand beside it says that the service runs. A stand-in, and a process a session
  started, stop the module as at every hand-over.
- A process a session's forwarder started runs the module only where
  nothing else would: the machine switch
  `OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO` allows it, the session that started
  the process was no automated run (`CI` set), no unit of the installer
  is on the machine, and the machine is on the brain store and serves the
  web page or writes the Markdown page. It still exits after its idle
  period, and the service with it.
- One service per store, whichever way it starts: the module goes through
  the service's own single-instance claim, so a service of its own that
  already runs (one started with the switch off) keeps the module off and
  is reported, and a start of the service of its own reports the module's.

With the switch off nothing changes: the unit runs the service of its own.

### Wakeups

Measured on Linux with Bun 1.4.5 (temp config and store, 120 s windows):
while the runtime holds a connected socket of its own (`node:net` and
`Bun.listen` alike) its event loop arms a 1 s and a 4 s housekeeping
timer, which kept an idle shared process with one session at about 200
wakeups a minute; a listening socket alone costs none. Bun 1.5.0 arms no
such timer for an idle connection, but older versions stay supported. So
the process takes each accepted connection over after its hello: it duplicates the
descriptor (`dup`), lets the runtime close its socket object, and serves
the duplicate with `Bun.file(fd).stream()` for reading and `node:fs`
writes (an `EAGAIN` retry timer exists only while a write is blocked).
Where the runtime does not expose the descriptor the connection stays on
the runtime's socket and works the same. What then remained was the
runtime's own repeating heap timer (a 1 s timer reading
`/proc/self/statm` for about thirty seconds after any work, then a 30 s
one, and the collector's helper threads); the shared process starts with
`BUN_GC_TIMER_DISABLE=1`, not a documented setting of the runtime, which
brings an idle shared process to about two wakeups a minute for about
3 MiB more memory at rest; the collector still runs when the program
allocates, and the process removes the variable from its environment so
its children run with the default. Without that timer a burst's heap
would stay while the process idles (measured: 76 MiB kept for as long as
it idled, against about 5 s with the timer on), so the process runs one
full collection once it has been quiet for 10 seconds after work: one
wake per burst, and no timer while it idles. With the watch module the
memory allocator's scavenger thread adds about ten more after each minute
check.

### What a session costs

Measured on Linux x64 with Bun 1.5.0, a config and a store of its own for
each row, and a host that registers the writer split, so a session means two
servers. Memory is the proportional share in MiB (Pss, the swapped part
included) right after the sessions opened, its highest point; an idle
process gives memory back later.

| Sessions | A process per session | Shared process | Forwarders | Shared, in all |
| --- | --- | --- | --- | --- |
| 1 | 113 | 49 | 0.3 | 49 |
| 7 | 602 | 55 | 2.1 | 57 |
| 20 | not measured | 60 | 5.9 | 66 |

The first column of twenty sessions was left out because forty servers of
their own would have disturbed the other work of the machine. The numbers of
a whole day are not in yet; the switch stays off by default until they are.

The watch service is part of every number: a process of its own in the
second column, a module of the shared process in the others.

- Idle, a forwarder never wakes up and the shared process does so 6 to 14
  times a minute. Seven sessions with processes of their own and a watch
  service woke up about 560 times a minute. Neither form writes to disk
  while idle.
- A session is ready after about 25 ms when the shared process runs and
  after about 250 ms when it starts it. A server of its own took about
  190 ms.
- One call at a time takes as long as on a server of its own. Calls that
  several sessions send at the same moment take turns: with seven at once
  the median of `brain_search` was 19 ms in place of 5 ms, and that of
  `brain_note` 134 ms in place of 65 ms.

### Not in this release

Hosts that could speak HTTP still use the forwarder. Windows on arm64 has no
forwarder binary and keeps a process per session. An install from the plugin
market or from git carries no binary either, unless you build one. The switch
is off by default on every system. Turn it on where you run many sessions at
once, and off again with the same variable: a session that runs keeps its
process until it ends or loses it.

## Runtime capability window

Runtime capability flags are evaluated after the static scope. They can narrow
the tool list a process advertises, but they cannot widen `--scope writer` into
full-server tools. The full server always keeps `second_brain_capabilities`
available so clients and operators can inspect which tools were available or
withheld and why.

Examples:

```bash
o2b mcp --vault /path/to/vault --probe --json --disable-tool second_brain_query
o2b mcp --vault /path/to/vault --allow-tool brain_context --allow-tool brain_feedback
o2b mcp --vault /path/to/vault --max-tools 12
```

`second_brain_capabilities` returns `scope`, `server_name`,
`static_tool_count`, `available_tool_count`, `advertised_tool_count`,
`host_ceiling`, an `available[]` list, and a `withheld[]` list. Withheld
reasons are stable strings such as `disabled by runtime capability window`,
`not allowed by runtime capability window`, and `outside runtime capability
max tool window`.

`advertised_tool_count` is the number a host actually LISTS: available minus
the tools marked hidden, which `tools/list` filters out. Under the `catalog`
surface it is eight whatever the tool table's size - the capability
diagnostic, the six always-loaded Brain tools and `tool_hydrate` - and
everything the surface merely hides stays callable through `tools/call`. It
is the advertised number a host's ceiling applies to.

Eight is the no-window count. The window is applied before the count, so a
window that withholds one of those eight lowers `advertised_tool_count` with
it, and a tool the window withheld is not callable through `tools/call`
either - unlike one the catalog surface merely hid. The capability
diagnostic is the one tool no window withholds.

### The handshake instructions follow the window (since v1.56.0)

`initialize.instructions` used to be one frozen string per scope, so a host
that disabled `brain_note` still received a paragraph telling the agent to call
it. The text is now rendered from the same capability report: guidance whose
tool this runtime withheld is REMOVED rather than contradicted, and a block at
the end names each removed tool with the reason the evaluator produced.

A server launched with `--harness claude-code` has shorter texts of its own,
each of which ends before the place where that host cuts it (see "The pulse
rule and a host's cut" below). On every other host a runtime that withholds
nothing renders the whole text, so the only difference is in the withheld
cases. The one deliberate
exception is in the `catalog` body: the frozen string said every tool omitted
from `tools/list` stays callable through `tools/call`, which holds for the
tools the catalog surface hides and not for the ones a window withholds, so
that sentence now separates the two cases. The block lists the
tools this text would have instructed and cannot, not the whole withheld set -
a `--max-tools` window can withhold over a hundred tools, and pasting that list
into the first thing every agent reads would cost more than the removed
guidance did. On a surface that registers `second_brain_capabilities` the
block closes by pointing there for the complete report; no capability window
ever withholds that tool. The writer scope does not register it at all, so
there the block ends with the names - a handshake sending an agent to a tool
its own server answers `unknown tool` for would be the defect this rendering
removes, reintroduced by the sentence that explains the removal.

### The host ceiling (since v1.50.0)

`host_ceiling` reports what this build can say about the per-workspace tool
limit of the runtime that launched the server, and it is present on every
report — especially when the answer is "nobody has established one". A host
that caps a workspace at forty tools and is handed a hundred and ten drops
the excess in silence, so omitting the field where no limit is known would
be indistinguishable from a host with no limit at all.

| Field | Meaning |
| --- | --- |
| `target` | the install target from `--host-target`; `null` when the server was never told |
| `kind` | `declared`, `unbounded`, or `unknown` — three states, and `unknown` is never read as `unbounded` |
| `max_tools` | the published limit; `null` unless `kind` is `declared` |
| `source` | where the limit, or the published absence of one, is stated; `null` when `kind` is `unknown` |
| `reason` | why there is no answer; `null` unless `kind` is `unknown` |
| `within_ceiling` | `advertised_tool_count` against `max_tools`; `null` when there is no number to compare |

A server started by hand, or by a registration written before
`--host-target` existed, reports `kind: "unknown"` with a reason naming the
flag and the `o2b install --target <runtime> --apply` that regenerates a
registration carrying it. That is an UNCHECKED ceiling, not an absent one.

Today exactly one runtime declares a limit, 40 tools across every enabled
MCP server, which is why the registration generated for that runtime
selects the `catalog` profile. No runtime is `unbounded`; the member exists so a
host that publishes "no limit" is not recorded as unchecked. The full
resolution ladder for the profile that ends up in a registration is
documented under "Tool ceilings, `--host-target`, and the tool-profile
ladder" in [`cli-reference.md`](cli-reference.md).

## Tool-surface profiles and the two-pass catalog (since v0.37.0)

Named profiles bundle a scope plus capability window so hosts stop
hand-rolling allow/deny flag lists:

```bash
o2b mcp --vault /path/to/vault --tool-profile catalog
o2b mcp --vault /path/to/vault --tool-profile recall --probe
```

Profiles: `full` (default), `writer`, `catalog`, `recall` (memory
read/write surface, no admin tools), `minimal` (writers + context +
search), and `working` (the tools the product's own texts name, see "The
working profile" below). The `mcp_tool_profile` config key (env:
`OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE`) selects one without flags; an
explicit `--scope` or window flag wins over the profile's fields. An
unknown profile name FAILS CLOSED: `o2b mcp` exits `2` naming the known
profiles and where the bad name came from, rather than serving the full
surface - a typo in a profile meant to narrow an agent's tools must not
widen them (changed in the security hardening release; earlier versions
failed open with a stderr note). Hard-window profiles always retain
`second_brain_capabilities`, so withheld tools stay discoverable with
reasons.

The `catalog` scope is the two-pass surface: `tools/list` advertises
only the capability diagnostic, the six always-loaded Brain tools, and
`tool_hydrate`; every other tool stays callable through `tools/call`.
Call `tool_hydrate` with no arguments for the compact catalog (name,
one-line description, group), then with `names: [...]` for the full
input/output schemas of exactly the tools you need - unknown names are
reported per-name without failing the batch. Claude Code cannot call a tool
that is not listed, so there the instructions name another way,
`o2b tool-call <name>` from a shell, unless the launch withholds a tool.

### The working profile

`o2b mcp --tool-profile working` lists the writer set, every tool that a
skill, a text a hook injects, a server instruction or a refusal names to an
agent, `brain_artifact_get`, `tool_hydrate` and the capability diagnostic, 45
tools in all. Every other tool is withheld: a host cannot call it from this
server. What the memory provider of Hermes calls by itself works all the same
and is not listed, where the server was started with `--harness hermes`, as the
provider starts its own and as [`install/hermes.md`](../install/hermes.md) starts
a shared one. The background server of `o2b mcp http start` takes no `--harness`:
when Hermes uses it, give it the profile `full` or `catalog`. Every other one
withholds the calls that store the turns and the mirrored memory writes of
Hermes.

The profile is for a host that sends the definitions or the names of all listed
tools into every context. It is chosen by name (`--tool-profile`,
`OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE` or `mcp_tool_profile`) and is not the
default; `full` still lists every tool.

The instructions of the server then end with the way to the withheld tools:
`o2b tool-call <name>` runs one from a shell, whatever the profile. To list all
of them, set `mcp_tool_profile: full`, run `o2b install --target <host> --apply`
again for a host whose start command names the profile, and start a new session.
On Claude Code one shorter line names the shell call and the setting.
`second_brain_capabilities` answers with the full text in `withheld_remedy`,
beside the list of what is withheld. `tool_hydrate` still describes every tool,
marks a withheld one with `withheld: true` and gives the same `withheld_remedy`.
A server started with `--read-only`, or with a flag that switches tools off or
limits their number (`--disable-tool`, `--allow-tool`, `--max-tools`), names no
way to a withheld tool. The always-loaded writer server is the same under this
profile. A tool that a text of the product begins to name joins the profile in
the same change; `tests/mcp/working-profile.test.ts` holds it to the texts.

Open Second Brain 2.7.1 and earlier do not know `working` and refuse it:

- both MCP servers do not start where `mcp_tool_profile`,
  `OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE` or `--tool-profile` holds it, in a
  registration or in the service of `o2b mcp http`;
- `o2b install` and `o2b brain doctor` fail where `brain_install_tool_profile`
  holds it;
- `o2b install`, `o2b brain doctor` and commands that write, such as
  `o2b brain feedback`, fail where `install.tool_profile` in a
  `Brain/_brain.yaml` they read holds it.

Before a return to one of these versions set `full` in each of these places,
then run `o2b install --target <host> --apply` again for each host and start
the service again without the profile. Keep `working` out of the
`Brain/_brain.yaml` of a shared vault while a machine stays on one of them;
`o2b brain doctor` warns of it there.

### The tools of a child session

A server whose environment sets `OPEN_SECOND_BRAIN_SESSION_ROLE=child` serves a
session that works for another one
([Sessions that work for another session](how-it-works.md#sessions-that-work-for-another-session)).
The full server lists `second_brain_capabilities`, `brain_context`,
`brain_query`, `brain_search`, `brain_read_note` and `brain_artifact_get`; the
writer server lists `brain_context` alone. Every other tool is withheld, and a
call of one is refused, apart from what the memory provider of Hermes calls by
itself: the recall gate, the context pack, the skills to attach, the memory
bridge and the capture work in a child too and stand in no list, where the
server was started with `--harness hermes`. The instructions say who the agent
is, where its report goes, how to look something up, and that tools are
withheld. `brain_context` answers there with an empty `pulse` and no pinned context.

`--tool-profile`, `OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE` and a window flag of
that launch win over this list. `mcp_tool_profile` in the machine config does
not, and neither does a `--tool-profile` beside `--host-target`, which is how
`o2b install` writes the profile into the start command of a host: so one
setting cannot undo the list for every child session. A shared process
decides for each connection by the environment its session came with; the
network server follows its own process environment. Any other value of the
variable changes nothing.

### The dream executor profile

`o2b mcp --tool-profile dream-executor` is the server of a dream session:
the short session the dream worker starts with the user's own agent to
answer work of the dream queue (see [dream.md](dream.md)). It is exact:

1. `tools/list` holds three tools and nothing else, not even
   `second_brain_capabilities`: `dream_work_take {}` (one ready item with
   its question, payload, bounded evidence and answer shape, or
   `{ item: null, reason }`), `dream_work_answer { id, generation, value |
   text, model, confidence? }` (the queue's answer rules; the agent
   recorded is the worker's name for the command it started, the model is
   what the session states) and `dream_work_finish {}` (releases every
   lease the session still holds). With `dream_agent_batch` above 1 a take
   answers `{ items, reason }` and an answer call carries a list. The answer
   of a take is at most 38,000 bytes as it is sent; an item larger than that
   comes in parts (`part`, `parts`), one per take, and is answered after the
   last (see [dream.md](dream.md#how-much-one-take-hands-out)).
2. `resources/list`, `resources/templates/list` and `prompts/list` answer
   empty lists, `resources/read` is refused, and `initialize` advertises
   tools only, with the session's fixed task as its instructions.
3. It starts only for a live run: the worker writes a device-local run
   record and hands the session's server the run id
   (`OPEN_SECOND_BRAIN_DREAM_RUN`) and a token
   (`OPEN_SECOND_BRAIN_DREAM_TOKEN`). Without a matching, unexpired run of
   the current dream owner the server exits `2`, and every call is checked
   again: a refused call writes nothing.
4. It is not a value of `mcp_tool_profile` and not an install profile:
   that key names it as an unknown profile and `o2b mcp` refuses to start.

### Dream at session entry

The server runs the dream day check (see
[dream.md](dream.md#how-dream-starts)) at `initialize` and at the first
tool call of a new UTC day, so a host without a session start hook still
starts the day's dream pass on the dream owner's machine, and a server
that lives for days checks again each day. On a closed day the check reads
one small device-local record and returns; when a pass is due it starts
one detached worker and the call does not wait for it. A server started
inside a dream session (`OPEN_SECOND_BRAIN_DREAM_RUN` set) runs no check.

When a dream digest is pending, the `initialize` instructions announce
it: "A dream digest is available: read o2b://digest/latest or call
brain_brief with view=digest." On Claude Code the writer server alone
announces it. This is how a host without a session start
hook learns of it; hosts with a session start hook also show the digest
once at session start.

With `OPEN_SECOND_BRAIN_PROMPT_MEMORY=deferred` in the environment of the
connection the answer to `initialize` has no `instructions` at all, and
nothing it would have announced counts as shown. `tools/list` is the same.
The hooks read the same variable
([how it works](how-it-works.md)).

## Skill surface (since v0.37.0)

`list_skills` returns the agent skills shipped in the plugin's
`skills/` directory plus the machine's own skills folder (its entries
shadow shipped ones by name): `Brain/skills/` on a machine that keeps the
legacy tree, `<vault>/skills/` once it uses the brain store, and a
device-local `skills/` folder with no vault. Skills are always files, never
store records; the migration moves `Brain/skills/` to `<vault>/skills/`. `get_skill` fetches a skill's SKILL.md by
name; an optional `file_path` reads an auxiliary file and is
path-traversal-guarded to the skill directory. `skills_attach` scores
skills against the current turn text with a deterministic BM25-style
scorer and returns a char-budgeted block of top matches; it returns
`enabled: false` with an empty block unless the `skill_auto_attach`
config key is `"true"`, so default per-turn injection is unchanged. The
native Hermes provider calls it from `prefetch()` fail-soft.

A line `deprecated: true` or `deprecated: <reason>` in the front matter of a
`SKILL.md` retires the skill. `skills_attach` no longer offers it, with or
without the decision model, and it changes the score of no other skill.
`list_skills` and `get_skill` still return it, with `deprecated` holding
`true` or the reason; other skills do not carry the field. `false` and an
empty value retire nothing. A retired copy in the machine's own folder still
hides the shipped skill of the same name, so neither is offered.

Three properties of that surface come from the offer chain (v1.43.0):

- **`list_skills` reports what a skill shadows.** Each entry carries a
  `shadowed` array of the same-named skill directories it overrode, in
  discovery order. Previously the losing path was discarded, so an
  operator reading a surprising skill body had nothing telling them a
  second copy existed. An empty array means discovery found none.
- **`skills_attach` returns an `offer_id`.** It is a content-addressed
  digest of the offer itself - the normalised turn text plus the offered
  `(name, path)` pairs in rank order - so anyone holding the offer can
  recompute it and no offer store has to exist. It is `null` when nothing
  was offered; an offer that was never made has no identity. The rendered
  block cites the id too, so an agent that reads only the block can quote
  it back.
- **`get_skill` accepts that `offer_id`.** The runtime's session log then
  records which offer the fetch came from, and `o2b brain import-session`
  stamps it onto the `skill_invoked` continuity record, where
  `joinSkillInvocationsToOffers` joins the invocation back to its offer.
  A malformed id is refused rather than dropped AT `get_skill`, which can
  answer its caller: `isSkillOfferId` rejects it with `INVALID_PARAMS`. The
  import boundary cannot refuse anyone - the session log is historical and
  its author is gone - so `readSkillOfferId` reports a non-conforming value
  the same as absence, and a host-native skill call carrying a junk id is
  stamped with no offer and reads as unattributed. The two surfaces answer
  the same malformed value differently, on purpose, and only one of them
  can tell anybody. A call citing no offer is stamped exactly as before and
  reads as unattributed, never as belonging
  to a nearby offer. The id is the acting agent's claim about where an
  invocation came from: checkable (well formed, and recomputable from the
  offer), not authenticated - this system has no credentials to
  authenticate it with. The join is also retrospective, because an
  invocation is only observed when a session log is imported.

The join surfaces as ONE count under two spellings, which is worth stating
because they look like two figures: `brain_skill_proposals` with
`operation: "usage"` returns `offerAttributedCount` per skill, and the same
number prints as `from_offer=` on `o2b brain skill-proposals usage`. It
counts the invocations of that skill which cited an offer, out of
`invocationCount` total. The remainder are not unattributed by error - most
runtimes' skill calls follow no offer at all.

When the optional `skills` decision-model use is `shadow` or `enforce`,
`skills_attach` also returns `decision_model: { mode, applied, degraded?, model? }`
and, in `enforce`, may offer a subset or reorder of the BM25 shortlist chosen
by two decision requests. The field is absent while the use is `off`, the
default. See [Skill selection](decision-models/skills.md).

`skills_attach` additionally applies a discriminating-term floor: a
candidate whose entire match rests on terms more than half the descriptor
corpus carries is dropped rather than offered, because such a term is
evidence for no skill in particular. The only input is corpus document
frequency, so the rule holds in any language and there is no word list
anywhere in its derivation. A single-skill corpus carries no
discrimination at all, so the floor abstains there rather than dropping
the only candidate.

Three optional config keys (each with a matching environment variable)
tune the surface; each is off/unset by default, so behaviour is
unchanged unless an operator opts in:

- `skills_dir` (`OPEN_SECOND_BRAIN_SKILLS_DIR`) overrides the skill
  discovery root, replacing the default skills folder with an arbitrary
  path (e.g. an external `~/.hermes/skills/`) without symlinks. `~` is
  expanded; a relative value is anchored to the directory of the resolved
  config file so the root is the same regardless of the process working
  directory. The shipped `skills/` root is still scanned.
- `skills_attach_triggers` (`OPEN_SECOND_BRAIN_SKILLS_ATTACH_TRIGGERS`),
  when `"true"` or `"1"`, folds each skill's `triggers` frontmatter field
  into the scorer as a 2x BM25 tag signal (alongside name at 3x and
  description at 1x). When unset, `triggers` is ignored and scoring stays
  name + description only. The `triggers` field accepts a scalar string
  (`triggers: "research lookup"`) or an inline array
  (`triggers: [research, lookup]`); the scorer also emits overlapping
  bigrams for runs of ideographs, so a query of ideographs written without
  spaces can match a trigger keyword.
- `skills_attach_usage_ordering`
  (`OPEN_SECOND_BRAIN_SKILLS_ATTACH_USAGE_ORDERING`), when `"true"` or
  `"1"`, reorders the survivors of the discriminating-term floor by a
  bounded composite of lexical score and observed invocation usage,
  `score * (1 + 0.5 * weight)`, with `weight` a ranking weight in (0, 1]
  built so frequency stays visible among recently used skills: the
  skill's recency decay (the same 30-day half-life curve the usage
  report shows, measured from its last dated invocation) times
  `log(1 + count) / log(1 + maxCount)`, where `count` is the skill's
  deduplicated invocation count and `maxCount` the largest count among
  the usage rows that join a discovered skill. A skill invoked hundreds
  of times this week therefore outranks one invoked once yesterday,
  where the usage report's decay value saturates at 1 for both and the
  name tie-break would decide; when every joined count is 1 the ratio is
  1 everywhere and the ordering is recency alone. A skill still never
  rises by more than half again its own lexical score, so a wide
  relevance gap stays decisive and the floor is never crossed by weight.
  Equal composites resolve by name ascending,
  and the returned `score` stays the untouched lexical score. Usage
  joins onto the discovered skills by name, deterministically and
  without a word list: a `skill_invoked` record whose skill string
  equals a discovered name joins exactly, a plugin-qualified invocation
  (`vendor:name`, the shape the Claude Code `Skill` tool records) joins
  through the longest suffix after a colon that names a discovered
  skill, and a key matching nothing is dropped - unknown is never
  guessed onto a nearest-looking name. Private records never count: the
  continuity read drops `private` rows the same way every reader does.
  The count is also unscoped: every `skill_invoked` record counts,
  whichever agent or owner produced it, so at a remote or shared reach
  the ordering reflects other owners' activity, not only yours. With
  the flag off - or on, in a vault with no usage records - the
  offer is byte-identical to the lexical order. The cost of opting in
  is one whole-continuity-store read per attach call - a scan of every
  `skill_invoked` record, so it grows with the invocation history (the
  same read `o2b brain skill-proposals usage` already prices); it is
  not memoized, because the append-only store exposes no cheap signal a
  cache could invalidate on, and a stale ordering would be worse than a
  slow one. A bounded trailing window is a documented follow-up, not
  shipped.

## Workspace Insight Suite tools (since v0.38.0)

`brain_search` accepts `global: true` for cross-vault union search:
one query fans out over the active vault, registered profile vaults,
and read-only recall sources (managed by `o2b brain source`), merging
results by score. Each result carries an additive `origin` field plus
an `origin:<label>` reason (`local`, `profile/<name>`,
`source/<alias>`). Non-active origins search with self-healing and the
query cache disabled, so an external vault is never written to; a
missing index degrades to a per-origin warning.

`brain_trigger` is the consolidated trigger-queue tool: `scan`
generates deduped triggers from semantic-health and retention data,
`list` / `history` read by effective lifecycle status,
`acknowledge` / `dismiss` / `act` transition one trigger. Cooldown keys
keep the same issue from reappearing while an earlier trigger is open,
snoozed, or cooling down after an acted twin; `brain_brief`
`view="morning"` surfaces capped pending
triggers and marks them delivered (once per `trigger_cooldown_days`) for
a caller at local reach; below local reach it shows no trigger section
and marks nothing delivered, because the queue is the operator's own.
`suppress` silences a cooldown key indefinitely - it is legal from any
status and carries no clock, so the finding never re-nags - and
`unsuppress` restores the status suppression interrupted along with its
original cooldown arithmetic. Suppressed triggers are terminal: hidden
from `list`, present in `history`, never in the brief. `snooze` is
suppression's time-boxed sibling: it defers an open trigger for a
bounded window (three days when the caller names none) or until the
finding fires again, whichever comes first, and `unsnooze` wakes it by
hand. The wake (the window's end, a refire, or an explicit `unsnooze`)
restores the exact status the snooze interrupted. A snoozed trigger
is terminal like a suppressed one: hidden from `list`, present in
`history`, never in the brief, and governed by its snooze window rather
than the TTL expiry clock, so a long snooze cannot be cut short by
expiry. Dismissal carries no clock: a dismissed finding stays dismissed
for however long every re-fire rests on artifacts the dismissal already
covers, and returns - as a new record through the normal creation path,
never as a status flip of the resolved one - only when a scan fires it
on a source artifact the dismissed record does not name. That
comparison is set-based and order-insensitive, so a narrower sighting
of the same grounding is not movement; an acted twin keeps the plain
cooldown window after its resolution. A candidate an
existing record silenced increments `occurrences` and stamps
`last_seen_at` on that record, whatever silenced it - suppression, an
open twin, a snooze, a dismissal, a cooldown window, or the per-kind
cap - so silence is
auditable. Two limits are exact rather than implied: one scan seeing the
same finding twice counts once, so `occurrences` counts scans and not
candidates, and a candidate silenced before any record for its cooldown
key existed has no ledger to write to and is reported only in `skipped`.

One unreadable record never costs the operator the rest of the queue.
`scan`, `list` and `history` each return an additive `unreadable` array -
`path`, the frontmatter `key` at fault (`null` when the file itself could
not be read), and the refusal text - so a hand-edited record is named
instead of omitted, and the readable records stay listable and
transitionable while it is broken. `brain_brief` `view="morning"` carries
the same information as `triggers_unreadable` plus a
`trigger_queue_error` when the queue could not be read at all, and
renders both into the brief text: an absent pending-trigger section now
means the queue was read and held nothing.

`brain_deep_synthesis` assembles a deterministic topic dossier
(matched notes, agreements, contradictions, stale claims, knowledge
gaps; `triggers: true` enqueues findings). It also returns a
`strongest_objection` — the single best-formed counter-finding
(`basis`: contradiction → superseded → stale → knowledge_gap →
thin_evidence) framed as a steelman seed against the dossier's implicit
conclusion, or `null` for a larger internally-consistent body.
`brain_idea_discovery`
ranks next-direction candidates from open questions, orphan notes, and
aging inbox signals.

`brain_recall_gate` emits a `gate_telemetry` continuity record per
decision when the `recall_gate_telemetry` config key is `"true"`
(default off) - decision, stable reason, host, SHA-256 prompt prefix;
never the raw prompt. `brain_recall_telemetry` gains `gate_list` /
`gate_summary` operations. Since v1.82.0 a record whose call carried a
measured quality also carries the graded surfacing key - `key`, `tier`
and the `channel` the decision arrived over - and `gate_summary` counts
the measured records by tier; the opt-in-off path records nothing, and no
new record kind exists.

The MCP server emits one `mcp_route_latency` continuity record per tool
call when the `mcp_route_metrics_enabled` config key
(`OPEN_SECOND_BRAIN_MCP_ROUTE_METRICS_ENABLED`) is `"true"` (default
off): tool name, scope, status (`ok`/`error`), duration, and the sorted
set of argument KEY NAMES only - never argument values. The emit is
gated and fail-open, so it can never fail or slow-fail the call it
measures beyond one synchronous continuity append. `brain_route_metrics`
reads them back (`operation: "list"|"summary"`).

Since v1.74.0 a record can also carry `stages`: the wall time the call
spent in each write stage, as `{ name, ms }` entries. Names come from a
closed nine-name allowlist (`validate`, `idempotency_lookup`,
`near_duplicate_lookup`, `document_write`, `idempotency_remember`,
`log_append`, `preference_write`, `write_receipt`, `lint`); any other
name and any negative or non-finite value is dropped before the record is
written, and the key is absent when no stage ran. Stage timings never
appear in the response of the call being measured, only in its
continuity record. `brain_route_metrics` `summary` adds a `stages`
roll-up per route (count, average and p95 per stage name); a route
without stages has no `stages` key.

The full observability contract behind these tools - event kinds,
always-on vs opt-in status, correlation IDs, payload safety, and the
continuity schema version - lives in `docs/observability.md`.

## Hermes integration

Hermes discovers MCP servers from `~/.hermes/config.yaml` under the
`mcp_servers` key. After installing this plugin, register the MCP server on
the same machine that hosts the vault.

The Hermes CLI accepts the registration directly:

```bash
hermes mcp add open-second-brain --command o2b --args mcp --vault /path/to/vault
```

`--args` is a single flag; everything after it on the line (here
`mcp --vault /path/to/vault`) is collected as the argument list and forwarded
to the MCP server's command line. Do not wrap all of those arguments into one
quoted shell string and do not repeat `--args` per token — both forms make
Hermes pass a single concatenated argument to the MCP server.

You can also edit `~/.hermes/config.yaml` by hand:

```yaml
mcp_servers:
  open-second-brain:
    command: o2b
    args: ["mcp", "--vault", "/path/to/vault"]
    enabled: true
    timeout: 30
    tools:
      include:
        # Drop any line below to disable a specific tool, or remove the
        # whole `tools.include` block to expose every advertised tool.
        - second_brain_status
        - second_brain_query
        - vault_health
```

If you run Open Second Brain from a checkout instead of an installed package,
point `command` at the absolute path of `scripts/o2b`:

```yaml
mcp_servers:
  open-second-brain:
    command: /srv/projects/open-second-brain/scripts/o2b
    args: ["mcp", "--vault", "/path/to/vault"]
```

After editing the file, run `/reload-mcp` inside Hermes to pick up the new
server.

The Hermes plugin manifest (`plugin.yaml`) advertises this MCP entrypoint via
the `mcp_server` field so future Hermes releases can auto-register the server,
but the official Hermes config flow is the source of truth today.

## Updating the MCP registration

Updating the plugin via `hermes plugins update open-second-brain` does not
rewrite `~/.hermes/config.yaml`. Your existing `mcp_servers.open-second-brain`
entry keeps working as long as the `command` and `args` you originally
registered still resolve.

After an update:

- Restart the gateway so the MCP subprocess is reloaded:

  ```bash
  hermes gateway restart
  ```

- If the new release adds a flag, re-add the registration with the updated
  `--args` list (or edit the YAML by hand):

  ```bash
  hermes mcp remove open-second-brain
  hermes mcp add open-second-brain --command o2b --args mcp --vault /path/to/vault
  ```

`scripts/o2b mcp --vault /path/to/vault` from the checkout can be used to
sanity-check the server before re-registering it.

## Removing the MCP registration

To remove just the MCP server without uninstalling the plugin, run:

```bash
hermes mcp remove open-second-brain
hermes gateway restart
```

`hermes mcp remove` deletes the registration entry. Open Second Brain runs
over stdio (JSON-RPC 2.0) and does not use OAuth, so there are no tokens for
this server specifically; the OAuth-token cleanup `hermes mcp remove` performs
only matters for transports that authenticate that way. The installed plugin
and its CLI commands stay in place, so `hermes plugins update` will continue
to track new releases.

To remove both the MCP server and the plugin itself, follow the
`Uninstalling` section in the project README. Open Second Brain never edits
`~/.hermes/config.yaml` on your behalf, and `o2b uninstall` is a read-only
helper that prints the exact Hermes commands to run.

## Claude Code and Codex

The Claude Code plugin manifest exposes `o2b mcp` as a regular command that
Claude Code can invoke. Codex installs the same `scripts/o2b` script through
its plugin manifest, so the MCP entrypoint is reachable from a Codex shell as
well. There is no auto-registration into Codex's MCP discovery — add the
server to your Codex MCP config the same way as Hermes.

## Writer split (Claude Code 2.1.121+)

The plugin manifest `.claude-plugin/plugin.json` declares **two** MCP-server entries inline under `mcpServers` (there is deliberately no `.mcp.json` at the repository root: Claude Code would also load it as a project config for sessions started in a checkout, where `${CLAUDE_PLUGIN_ROOT}` is unset and both servers fail to spawn):

- `open-second-brain` - the full surface, whose advertised tool count is stated once under "Tool Highlights" above (including the consolidated `brain_brief`, `brain_analytics`, and `schema_inspect`, plus `brain_health`, `brain_mcp_landscape`, `brain_agent_query`, `brain_agent_diff`, `brain_recall_gate`, `brain_pinned_context`, `brain_memory_bridge`, `brain_pre_compress_pack`, `brain_audit`, `brain_sources`, and `brain_switch_vault`) and the 18 predecessor names removed in 1.0.0, which are not listed and answer a tombstone error naming the replacement tool and `view` (see "Consolidated views and deprecated aliases" above); subject to Claude Code's `MCPSearch` tool-search deferral when MCP definitions push the system prompt past 10% of the context window.
- `open-second-brain-writer` - a minimal always-loaded surface of six tools: `brain_feedback`, `brain_apply_evidence`, `brain_note`, `brain_pinned_context`, `brain_pulse` (the pulse board, see "The pulse board" below) and `brain_context` (the rules for the caller's project and its pinned note, for a session that got no start text, v0.16.0; its handler regenerates the shared `active.md` when absent or stale, so it is a writer under the concurrency kind too). The agent records taste signals, evidence events, milestone notes, and current-task pinned facts, reports significant outcomes to the owner and asks the owner through the pulse board - and fetches the active rule digest at session start in runtimes without a SessionStart hook - without a ToolSearch round-trip on every session boot.

`brain_note` takes an optional `topic` (change topics-by-project): an open topic of the project the server works in (its page name, title or id). The note joins it at once with the agent's authority and the answer carries `topic` (`attached`, the topic's `id`, `name` and `title`, the note's record id `note`, and the assignment's `record`, or `reason` when the note was written but could not be attached; then `note` lets the caller assign it with `brain_topic` instead of writing the note again); a name that is no open topic of that project writes nothing and is refused `INVALID_PARAMS` with the project's open topics listed, and so is any `topic` on a machine that still writes notes to the vault's day log, where no topic can hold a note. A name never creates a topic. See [topics.md](topics.md), "The working agent grows topics".

Both servers reuse the same backing CLI (`o2b mcp --scope writer` vs the default `--scope full`), and since v1.70.0 both are registered with `--harness claude-code`. Handlers are byte-identical: a tool that both servers list runs the same code path. On Claude Code the instructions of the two share the identity line and the core and the guards of the pulse rule, and each asks in its own words to call `brain_context` first; nothing else stands in both (see "The pulse rule and a host's cut" below); on another host the writer's text also tells the agent to prefer the writer copy.

`brain_feedback` files the signal (`sig-<date>-<slug>`) and a `force_confirmed: true` rule (`pref-<slug>`) under a slug of the topic that keeps letters of any script, so a topic written only in letters outside the Latin script keeps those letters, lower-cased and joined by hyphens (it was `unnamed-<hash>` before), and a topic that joins such a word to `release` keeps both words (it was `release`). A topic whose rule an older release filed under the Latin-only slug keeps that slug when that rule carries the same topic (the dream pass's topic key: case, whitespace and quote forms aside): a force-confirmed re-record meets the existing rule and is refused as existing, never written as a second rule beside it, and a plain re-record reinforces it on the dream pass, which groups signals by topic. A rule the caller may not read is not consulted, so the slug is the one an absent rule gives. An ASCII topic keeps its slug and reads nothing to derive it. The `brain/topic/<slug>` tag follows the same rule, except where the readable slug fails the tag rule (a script whose words carry combining marks), which keeps the Latin-only form. Fact markers name their derived rule the same way.

`brain_feedback`'s `scope` argument stays optional. When the vault declares `feedback.default_scope` in `Brain/_brain.yaml`, a call that omits `scope` records the signal under that default category; an explicit `scope` always wins, and with no default configured a scope-less call stays scope-less. The same effective scope is reused for a `force_confirmed: true` preference so the preference and its signal share one scope. The configured value is validated against the same constraints as any signal `scope` (non-empty after trim, single-line, at most 128 characters).

## The pulse board

`brain_pulse` is where the agents of each project report to the owner
and ask the owner. An outcome the owner should know without opening the
chat (a merge, a deploy or a release, an acceptance verdict, a failure, a
published task or pull request, a changed decision) is a `notice`: it
needs no reply, and only the owner ends it. What an agent needs from the
owner is a question, an approval or an action only the owner can take.
"Notices" below says how a notice differs from an ask, and "What the agent
needs from the owner" gives the rule that tells an agent when to raise
each. The board lives in the brain store, in a stream of its own
(`pulse`, in the `shared` partition only), so every machine on the store
folds the same board from the same records. A machine that is not on the
store answers `not-on-store` with the cause (no store: run `o2b store init`
on one machine; no device id; a lost partition). The tool is on the
always-loaded writer server and on the full surface; the owner works the
same board from a terminal with `o2b brain pulse` (see
[cli-reference.md](cli-reference.md#the-pulse-board)).

### Reading the board

`op: "read"` takes `scope` or `tokens`, not both:

1. `scope: "project"` (the default) answers the caller's project, and every
   project when the caller has none; `scope: "all"` answers every project.
   The answer is `{ status: "ok", note, group, scope,
   groups: [ { project, lines, sessions, more_sessions, items, more,
   open_by_agent } ], replies: [ { token, project, answer, answered_at } ]
   }`. The groups come in the page's order; `sessions` are the project's
   blocks of work lines shown (at most three, the most recently active
   first, each `{ label, tag, lines }`: `label` is the agent's name while
   the project shows two blocks or more, `tag` the first six characters of
   the session stamp when two labels match), `more_sessions` counts the
   other live blocks, and `lines` (`now`, `recent`, `next`) is the caller's
   own block, else the most recently active one; `items` are its open and
   answered items in the page's order, at most 15, each with `token`,
   `displaced`, `was`, `kind`, `state`, `waiting`, `summary` (cut to 120
   characters), `agent`, `deadline` and `stale`; `more` counts the rest.
   A notice shows `deadline` `null` and `stale` `false` here, whatever
   its records hold. `displaced` is true while another item holds the number the item
   claimed (the page marks it "number is changing"), and `was` names the
   token a renumbered item was shown by, for seven days after its renumber
   (else `null`); no token ever holds a device id.
2. `tokens` (1 to 20 spellings of any form: a token, a 2.2.0 number, a
   former spelling) answers the full items they name, archived and
   displaced ones included: `{ status: "ok", note,
   items: [ { id, token, former_tokens, displaced, was, project, kind,
   state, round, waiting, meanwhile, deadline, summary, details, key,
   agent, device, session, raised_at, updated_at, stale, archived,
   keep_until, checkpoint, owner_command?, answers: [ { round, text,
   authority, at } ] } ], unknown: [ ... ], several: [ { spelling, items:
   [ <id>, ... ] } ] }`. `id` is the item's immutable id. When an agent in
   a project reads a live (non-archived) item that belongs to another
   project, `owner_command` carries the exact owner command to move it to
   the caller's project (`o2b brain pulse move <token> <caller letters> --as-owner`);
   items of the caller's own project and archived items omit the field. The items come in the page's
   order (the groups in board order, and in a group the open questions,
   approvals and actions, then the answered items, then the open notices,
   then the closed ones), whatever order the spellings
   name them in; archived items, which are on no page, come last. This
   read shows a notice in full, the deadline an earlier release stored
   for it included. A
   spelling that names nothing is listed under `unknown`; one that names
   several items lists them all under `items` and is listed under
   `several` with their ids; a spelling of the wrong form refuses the read
   `invalid` naming `tokens`, with its position as `index`.

Board order, the same on the page, in a read, in a write's compact board
and in the session start block: the projects in the order of their first
project record, then the groups 2.2.0 wrote that no write from their
folder has adopted yet, under their old label, then "Outside projects";
never by name or by activity; inside a group the open questions,
approvals and actions in number
order (2.2.0 numbers first, by slot, then by number; tokens by number),
then the answered items that wait for the agent, then the open notices
by the time of their newest effective change (newest first, ties in reverse
number order), then the work lines,
then the closed items, the most recently closed first (the page shows
three and counts the rest). A change that alters what the owner reads
(summary or details as displayed, becoming a notice, a replacement claim
that held, or an owner move) moves an older open notice to the top of its
project's news, while an edit leaving displayed content unchanged does
not; and a burst
of notices never pushes an ask out of a listing that shows only its
first items. Asks keep their number order; nothing else is ordered
by waiting, deadline, age
or activity. There is no priority field and no cap on the number of
items.

No answer, read or write, a refusal included, names a language: the
board has none (change pulse-writing-language). A read answer carries
`note`, the ask rule in one line, for a host without hooks. Every text the
owner reads on the board (summaries, details, work lines, answers, change
texts, spoken texts) is written in the language the agent speaks with the
user in its session, or in another one the user asks for; see "Language,
session start and `brain_context`" below.

### Writing the board

`op: "write"` takes `lines`, `changes` (1 to 20), or both:

1. `lines` (`{ now, recent, next, change_text, spoken_text }`) replaces the calling
   session's block of work lines whole: `now` is one line or `null`,
   `recent` and `next` up to three lines each; an absent `now` means none,
   an absent `recent` or `next` means empty. A write that changes the
   block, one that clears it included, takes `change_text`, one sentence on
   what changed in the session's work, by the rule of a change text ("The
   change text" below): without it the write is refused `invalid` naming
   `lines.change_text`, before the store is touched, and so is a sentence
   that breaks the rule. Lines equal to the session's own block write
   nothing and answer `already_recorded`; a `change_text` given with them
   is still checked by the rule. Every `change_text` of the lines goes with
   a `spoken_text`, by the rule of a spoken text ("The change text" below):
   one missing or breaking that rule is refused the same way, naming
   `lines.spoken_text`. A block is kept by the project and the
   session stamp, never by the machine; it leaves
   the board when the session ends (the `pulse-session-end` hook) or four
   hours after the session's last board write, and comes back with its
   next one. Where the host gives the session no identity, `lines` is
   refused `invalid` naming `session` and items are accepted. What each
   host gives: Claude Code, its session id; any host whose writer and hooks
   both see `OPEN_SECOND_BRAIN_SESSION_ID`, that value; Codex, Hermes, Grok
   Build, OpenClaw and opencode without that variable, none.
2. `changes` is a batch of actions, each an object with `action` and the
   properties that action takes; any other property is a shape error.
3. `owner_language` (optional): the tag of the language the write's texts
   are in (`en`, `en-GB` and the like). It sets nothing and is never
   refused: when it is a tag, the agent's records of the write carry it
   and the change command reports it as the `language` of the changes the
   write makes; any other value, or none, leaves that `null`. Agents of
   earlier releases send the language the owner writes to them in, which
   is the same tag.

| `action` | Required | Optional |
| --- | --- | --- |
| `raise` | `kind`, `summary`, `change_text`, `spoken_text`; `waiting` unless `kind` is `notice`; `meanwhile` when `waiting` is `continuing` | `key`, `details`, `deadline` (not for a `notice`), `replaces` |
| `edit` | `number`, `change_text`, `spoken_text` and at least one optional field | `kind`, `summary`, `details`, `waiting`, `meanwhile`, `deadline` (`null` clears `details`, `deadline`, `meanwhile` or `waiting`), `replaces` |
| `close`, `withdraw` | `number`, `change_text`, `spoken_text` | `answer`, `keep_until`, `checkpoint` |
| `reopen` | `number`, `reason`, `change_text`, `spoken_text`; `meanwhile` when `waiting` is `continuing` | `waiting`, `meanwhile` |
| `answer` | `item`, `text`, `change_text`, `spoken_text` | none |
| `rename` | `letters` | `quote` |
| `checkpoint` | `label` | none |

`number` names the item by any spelling of it: its token (`o2b4`), the
number an item raised by 2.2.0 keeps (`12`, `2.1`), or a spelling it had
before a rename or a renumber. On a `raise`, `null` for `waiting`,
`meanwhile`, `details` or `deadline`, and on a `reopen` for `waiting` or
`meanwhile`, is the same as leaving the property out. An `action` outside
the list is a shape error.

`answer` records the owner's words (`text`) on the item whose immutable id
`item` names, as the owner's answer: the listed choice of a spelling that
names several items (the agent asks the owner which one is meant, and the
read lists each candidate's `id`), or a reply the owner insists on from
another project's session. It is the one change an agent makes to an item
of another project; doing the work and closing stay with the item's
project. An id no item has is refused `unknown-number` naming `item`.

`rename` gives the caller's own project new letters: `letters` are the
new letters. Without `quote` the rename is the agent's own and is
recorded on its authority. With `quote` it relays the owner's request,
`quote` holding the owner's own words that ask for the letters: the
server reads the calling session's log (Claude Code names it to a local
caller; it is looked for in the profile's `projects` folder and in the
machine's extra roots, `claude_session_roots` or its environment twin)
and records the rename only when `quote` stands in one of the owner's
turns there, with the check the task board applies to a relayed request,
and the letters stand as a word of their own in `quote` and in that turn
as the owner typed them. A quote that is not found so, or one given on a
host whose session log it cannot read, is refused `invalid` naming
`quote`, since an agent must not claim the owner's words; the refusal
says to send the rename without `quote` to record it as the agent's own.
Letters another project holds or held are refused `invalid` naming
`letters` and that project; the project's former letters stay reserved
to it and its earlier tokens keep naming the same items. A child session
cannot write the board, and from a shell the rename is the owner's
command `o2b brain pulse rename`, which renames any project.

#### The change text

Every change an agent makes to an item (`raise`, `edit`, `close`,
`withdraw`, `reopen`, `answer`) carries `change_text`, in the same call as
the change, and every write that changes the session's block of work lines
carries `lines.change_text`: one short sentence, in the language the
agent speaks with the user, that the owner gets as a notification, possibly read aloud. It says what
changed and for what and names the thing in words, so it stands by itself
and is clear to an ear, not only to an eye. On a `raise` it is the item's
gist in one sentence: what the owner should know or decide, in plain words.
A change of an item without it fails as invalid parameters naming
`changes[<i>].change_text`, before the store is touched. After both ends
are trimmed the text is refused `invalid` naming its property when it is
empty, carries a `<private>` region or the `***PRIVATE***` placeholder a
stripped one leaves (since 2.5.1; the pulse board is shared, so private
text stays out of it, as the other texts of the board are held to),
longer than 140 code points (200 until 2.4.0; a longer text an
earlier release stored is still shown), holds a line break (`\n` or
`\r`), a square bracket, a backtick or an address (`://`), or holds,
whatever the case and in a text of any language, an English phrase that
refers to an earlier reading: `since last time`, `since the last time`,
`like last time`, `as last time`, `as before`, `same as before`,
`as earlier`, `as above`, `see above`, `as mentioned`, `as discussed`,
`as previously`. Open Second Brain holds no phrase of another language, so
a text in another language is not read for one (a list in one other
language shipped until this release).

A text that passes these is checked by the rule of the ear (since 2.5.0):
wherever it stands in the sentence and whatever its case, it holds none of
these. Two parts are compared as written: a directory name, and the
exception made for a set of initials, which holds for capital letters only.

| What it may not hold | Examples | Write instead |
| --- | --- | --- |
| an address of any scheme, a `mailto:` or `tel:` address, a `www.` site or a bare domain | `https://example.com`, `mailto:someone@example.com`, `example.org`, `x.org`, `example.technology` | where it leads, in words |
| an e-mail address | `someone@example.com` | the person, in words |
| a file path or a file name | `src/index.ts`, `src/core`, `notes.md`, `Watch.ts` | the file, in words |
| the token of an item on the board now | `o2b4`, `=bc15` | the item, in words |
| an identifier or a hash: a git hash, a UUID, a long key, a word with an underscore between letters or digits | `a1e7c53`, `01JD3F5Q8Z0000000000000000`, `sess_4f7a` | the thing, in words; for a commit, what it did |
| code: a call or a command-line flag | `store.write()`, `store.cache.write()`, `--force` | what it does, in words |

A number, a version, a date, a time and a product name pass. This is how
the rule tells one from the other:

- A dotted name (`watch.ts`, `dev.example.org`) is a file name when its
  last label is a file extension, whatever the case of either (`Watch.ts`,
  `WATCH.TS`), unless it is a set of initials: single capital letters,
  each closed by a dot (`J.C.`, `D.C.`, `M.H.`, `U.S.`) are never a file
  name or a domain. That exception is compared as written, for capital
  letters only: `j.c.` and `J.c.` are file names. The file name is looked
  up before the rules that follow, which make no domain and save no file:
  `main.c` and `1.2.js` are file names. A dotted name that is no file is a version when its
  last label is digits only (`2.5.0.1`) or the labels before its last are
  digits only (`2.5.0.beta`, `1.2.rc`). It is a bare domain when its last
  label is two letters or more, whatever the case of the name
  (`example.org`, `Example.org`, `x.org`, `example.technology`); a last
  label of one letter is no domain, since no top-level domain has one
  letter (`U.S.`, `Ph.D.`, `a.k.a.`, `e.g.`, `9 a.m.`). A product is
  neither, as a whole dotted word and whatever its case: `Node.js`,
  `Vue.js`, `Next.js`, `Nuxt.js`, `Express.js`, `React.js`, `Three.js`,
  `D3.js`, `Ember.js`, `Chart.js`, `Discord.js`, `Deno.js`, `ASP.NET`,
  `Socket.IO`.
- Names round a slash or a backslash (two names or more, or one behind a
  slash after white space: `src/core`, `/etc`) are a path when the run
  opens with a slash or a drive (`/etc/hosts`, `C:\Users\name`), starts
  from here or from home (`./scripts`, `../lib`, `~/.config`), holds a
  backslash, holds a name with a file extension (`core/pulse/watch.ts`),
  starts with a common directory name (`src/core/pulse`; the names are
  `src`, `lib`, `docs`, `doc`, `test`, `tests`, `scripts`, `bin`, `app`,
  `apps`, `packages`, `config`, `dist`, `build`, `node_modules`, `etc`,
  `usr`, `var`, `tmp`, `home`, `plugins`, `skills`, `hooks`, `openspec`,
  each compared as written: `src/Core` is a path and `Src/core` is not),
  or, while its first name is not all capitals, holds an underscore or a
  name after the first joined by a hyphen (`my_module/lib` and
  `feat/pulse-notices` are paths; `TCP/IP-based` is words, and
  `TCP/IP_based` is no path either, though it is refused as an
  identifier). A hyphen in the first name does not count, so
  `Wi-Fi/Bluetooth` and `GPT-5.4/Claude` are words. The number of
  names alone makes no path, so `Linux/macOS/Windows`, `TCP/IP`, `CI/CD`,
  `dev/stage/prod` and `km/m/mm` are words. In a run of two names a
  product is no file, wherever it stands: `Python/Node.js` and
  `Node.js/Python` are a pair of technologies, not a path, unless another
  sign makes one (`src/Node.js`, `/Node.js/Python`). A run of three names
  or more holds a product for a file (`core/pulse/Node.js`). A run made
  only of digits is a date or a fraction and never a path (`05/12/2026`,
  `1/2`, `24/7`). The
  dot that closes a sentence is no part of a path: `core/pulse/watch.ts.`
  at the end of a sentence is the path `core/pulse/watch.ts`, and no
  fragment is quoted with a dot that closes the sentence. A last name
  made of dots is the path's own and is kept whole, in the middle of a
  sentence and at its end: `src/..` and `lib/.`.
- A dotted chain that ends in a call is a call, never a domain or a file
  name (`store.cache.write()`). The parentheses make the call: without
  them the chain is a dotted name (`store.write` is a domain).

The refusal names the property, what it found and the fragment, for
example `lines.change_text holds a file name (notes.md): name the file in
words`. The rule checks the shape of the sentence, not its meaning: it
cannot tell whether a sentence stands by itself, so leave out an
abbreviation of your own and a reference to earlier messages as well. The
text is stored on the change's record, trimmed.

Every change text goes with a `spoken_text` (and `lines.change_text`
with `lines.spoken_text`): one short sentence for the ear, at most 160
characters, saying that there is an update and what it concerns, written
by the agent for reading aloud. A write without one, or with an empty
one, is refused `invalid` naming the field, with what to write ("one
short sentence for the ear saying what changed and what it concerns"),
and the batch with it; every refusal of the field, whatever broke, ends
with the hint to write numbers and names in words as they are pronounced.
Besides every refusal of the change text rule (an
address, an e-mail address, a file path or file name, an item token, an
identifier, a hash, a call, a flag, a square bracket, a backtick, a line
break) it holds no ASCII digit, no mark of code (`<`, `>`, `{`, `}`, `|`,
`=`, `_`, `#`, `*`, `@`), no run of two or more exclamation or question
marks in any mix, and no mark three times in a row (`...`, `---`). No
text is refused for its language or its script (change
pulse-writing-language): a sentence in any script, Latin or not,
written left to right or right to left, is accepted. A
record an earlier server or release wrote without one is still delivered
with its change text spoken in its place, and one it wrote with up to 200
characters still reads. The rule of digits stays ASCII alone: a digit of
another script is not refused. Where the sentence came from — the
writer's own, or the product's template — the record marks (`fixed`), so
the snapshot, the payload and every queue an earlier release left say
alike what a voice reads; the authority of the record is never taken for
that mark. The sentence of a write of
work lines is stored on its `pulse-lines-session` record, trimmed, and
reaches the owner as the `text` of the line change in the change command's
document ([brain-store.md](brain-store.md#the-change-commands-payload)).
`rename` and `checkpoint` take none. A change no agent makes gets one English fixed
sentence, stored the same way: the owner's commands (`answer`, `done`,
`withdraw`, `reopen` of `o2b brain pulse`), a renumber, a rename of
letters, an adoption of a 2.2.0 group and an archive ("Answered by
the owner from a terminal.", "Closed by the owner from a terminal.",
"Withdrawn by the owner from a terminal.", "Reopened by the owner from a
terminal.", "Given a new number after two machines raised at once.",
"Given new letters for its project.", "Moved to its project.", "Moved to
another project.", "Archived after its retention ended."). A change a record of 2.2.0 made carries no
text and may have been made by an agent or by the owner, so its sentence
claims neither: "Raised by an earlier version.", "Edited by an earlier
version.", "Closed by an earlier version.", "Withdrawn by an earlier
version.", "Reopened by an earlier version.", "Answered by an earlier
version."; any other op of such a record gets the sentence of its op.

Each item of the board's snapshot (the device-local `pulse/board.json`)
carries `diff`, its ten newest changes in record order, newest last, each
`{ id, at, op, text, spoken_text, language, fixed, authority, via, answer, reason, sentence_key, sentence_values }`: the id of the record that made the change (the
same on every machine), that record's time, the op (`raised`, `edited`,
`closed`, `withdrawn`, `reopened`, `answered`, `renumbered`, `renamed`,
`adopted`, `moved`, `archived`), the sentence, the sentence as it is
pronounced when the agent gave one (`null` otherwise), the language tag
the writing agent stated (`null` when none), whether the
sentence is the product's template (decided where the record's sentence
was read: the record carried none, or its write marked the template; a
sentence the record's writer chose is not), the authority the record's
own body names, and the semantic marker of the record (`"seen"` for the
close the owner's mark of a notice seen on the page makes, `null`
otherwise). `answer` is the answer text the record holds (a close's
`answer`, or the text of an owner answer) and `reason` the reason a
reopen record holds, both `null` where the record holds none — an edit
record whose body carries a stray `answer` field carries `answer` `null`,
for validators allow unknown fields on old records. `sentence_key` and
`sentence_values` name the fixed sentence the entry shows by its stable
key and the values it takes, both `null` for a writer's own sentence
(the keys are listed in [brain-store.md](brain-store.md#the-sentence-key)),
and both are absent in a snapshot of an earlier release.
An entry of an earlier release reads with `spoken_text` `null`,
`fixed` `false`, `authority` `human`, `via` `null`, `answer` `null` and
`reason` `null`. The eleventh change drops the
oldest; nothing else is kept, and the list leaves with the item. A
renumber the fold ignores, a rename it rejects and a work line add
nothing. Neither the page nor a read answer shows it; the change command
receives the same `id`, `at` and `text` for each change
([brain-store.md](brain-store.md#the-change-commands-payload)).

#### Values

The values, counted in Unicode code points. A line break is any of a
line feed, a carriage return, a vertical tab, a form feed, U+0085, U+2028
and U+2029: a one-line field holding one is refused, and one that a record
already holds (written by an earlier version, or arriving by sync) is shown
with each run of them as one space, on the page, in the board document for
the browser, in the session block and in the prompt hook's lines.

1. `kind`: `question`, `approval`, `action` or `notice`. A notice keeps
   its kind (see "Notices" below).
2. `summary`: 1 to 120 characters, one line, at least one of them
   visible: a summary of white space only is refused `invalid` naming
   `summary` ("summary must hold a visible character"), on a raise, an
   edit and a restating raise, for every kind. It holds the essence
   alone, the result first: it is the line of a listing, a card and a
   notification. Quotations, addresses, lists of names and the reasons go
   to `details`, and a longer summary is refused with that advice. Text
   such as `Promise<void>` or a name in quotation marks is fine, since the
   page shows it as literal text. The limit binds new writes: an item an
   earlier version stored with up to 400 characters is read, shown whole,
   answered, closed and edited in its other fields as before, and cut at
   the end of a word where one line has less room.
3. `details`, a close's `answer` and an `answer`'s `text`: 1 to 1500
   characters, several lines allowed. The pages show an answer as plain
   text (the web page with its line breaks, the Markdown page on one
   line) and `details` as a small part of Markdown
   (["The details of an item"](#the-details-of-an-item) below). Write them
   in short lines: one option or step per line, numbered ("1." or "1)")
   when the owner picks among them.
4. `waiting`: `blocked` (the agent stopped this line of work) or
   `continuing`, with `meanwhile` (1 to 200 characters, one line) saying
   what the agent does meanwhile and on which assumption. A `notice`
   carries neither. A raise, an edit and a reopen are checked on the item
   as the change leaves it.
5. `deadline` and `keep_until`: a calendar date `YYYY-MM-DD` that exists.
   A `notice` takes no `deadline`.
6. `key`: 1 to 64 lower-case letters, digits and hyphens, starting with a
   letter or digit. It is for a retry of the same occurrence: raising it
   again restates that item (and may carry `replaces`); a changed
   conclusion on the same subject is a new item naming its predecessors
   with `replaces`.
7. `replaces` (`raise`, `edit` only): 1 to 10 item tokens of open,
   unanswered notices of the same project that this item supersedes;
   passing `replaces` on any other action fails as invalid parameters.
8. `reason`: 1 to 400 characters, one line; `checkpoint` and `label`: 1 to
   60 characters, one line; a work line: 1 to 200 characters, one line;
   `change_text` and `lines.change_text`: 1 to 140 characters, one line,
   by the rule above; `spoken_text` and `lines.spoken_text`: required with
   a change text, 1 to 160 characters, one line, by the rule of the spoken
   text above;
   `letters`: two to four lower-case letters and digits, the last a letter,
   never `q`; `quote`: 1 to 400 characters.

##### The details of an item

The web page and the Markdown page draw the same parts of a details text.
The web page shows the details of an open, an answered, a closed and a
replaced item, the Markdown page those of an open and an answered one.
What is none of these parts is shown as written, never dropped.

1. A run of lines is a paragraph with its line breaks; a blank line ends a
   block.
2. Lines that start with a number and `.` or `)` are a numbered list under
   those numbers, lines that start with `-`, `*` or `•` a bulleted one. A
   list line two columns or more deeper than the item above it opens a
   list inside that item, to four levels. A numbered list needs two items,
   so "1. 5 May 2026" stays as written; a single item that a code block or
   a text parts from a list of two or more belongs to that list when its
   number goes on from it, or into it. One line that counts its options
   inline with at least three markers of one spelling ("... 1) first 2)
   second 3) third") is a numbered list too.
3. A row with vertical lines, a line of dashes with as many cells
   (`:---`, `:---:` and `---:` align a column) and further rows are a
   table; when the first row starts with a vertical line, every row does.
   `\|` is a vertical line inside a cell. A line with a vertical line and
   no line of dashes under it is text. A table has at most 30
   columns, and the tables of one text have at most 1000 cells together;
   one that goes over either is text.
4. Lines between two lines of three backticks are a code block, lines that
   start with `> ` a quote (one whose text starts with a digit, such as
   "> 5 MB", is text), and `#` to `######` before a text a small heading.
   A table, a quote or a heading indented under a list item is text of
   that item: start it at the edge of the line.
5. Inside a line: `**bold**`, `*italic*` or `_italic_`, code between
   backticks, `[text](address)`, and an address on its own. A mark counts
   at the edge of a word only, so `snake_case` and `*.ts` stay as written;
   a backslash before a mark keeps it as text. A name that starts or ends
   with an underscore or an asterisk belongs in backticks.
6. A link opens an `https://` or `http://` address, on the web page in a
   new tab, and carries the whole address as its tooltip. A full stop, a
   comma or a closing bracket behind an address alone is not part of it.
   An address of more than 60 characters is shortened on the web page,
   never in its target. An address that hides where it goes (an unseen
   character, a direction mark, a backslash, a user name before `@`, an
   encoded line break) stays text, and where the words of a link hold
   anything that reads as another host than the one it opens ("example.org",
   "report.pdf", `localhost`, a number of four parts), or as another port
   of it, the host it opens stands behind it in brackets.
   On the Markdown page `$`, `==` and square brackets inside an address
   are percent-encoded.
7. HTML, images and other schemes stay text and load nothing. Code that
   starts with `=` or `$=` has these signs before it on the Markdown page,
   and a code block that starts with them stands there line by line, since
   a plugin of the editor would run it.

A short title, and everything else in the details:

```json
{
  "action": "raise",
  "kind": "notice",
  "summary": "Reply published in the thread about shared agent memory",
  "details": "[Open the reply](https://social.example/agent/status/1024), 2 minutes after the post.\n\n| Part | What it says |\n|---|---|\n| Question | How long to keep the notes a curator rejects |\n| Answer | **Two weeks**, then delete them |\n\nNext:\n- watch the thread until Friday\n- report replies as one notice",
  "change_text": "A reply went out in the thread about shared agent memory.",
  "spoken_text": "A reply is published in the thread about shared agent memory."
}
```

##### What a write answers

A successful write answers `{ status: "ok", group, lines:
"recorded" | "already_recorded" | null, results: [ { index, action, token,
outcome, kind, state } ], board: { lines, items, more }, replies: [ { token, answer,
answered_at } ], open_by_agent }`: one result per change, with the token
as shown (`null` for a `checkpoint` and a `rename`, whose result carries
the new `letters`) and its outcome, `recorded`, `updated`,
`already_recorded` or `not-recorded`; a change of an item the board holds
also carries the item's `kind` and `state` after the change, whether or
not the compact board lists it (absent on a checkpoint, a rename and a
name); a change whose `replaces` named notices that had ended without a
successor lists their tokens under `already_ended`; the project's compact
board as in a read; the replies of the project not yet picked up (below);
and the open items per agent.
When the batch committed whole, created at least one new notice (not a
keyed restatement), no change as sent carried `replaces`, and at least
one other notice of the project that was open before the batch is still
open after it, the answer adds `hint` (a fixed English sentence naming
the count and the first new notice's token) and `hint_tokens` (up to ten
tokens of those other open notices, newest change first) so the agent can
read them in full even when the compact listing omits them; a batch
written in part carries no hint, and the hint is not stored and raises no
notification.
When the records were appended but the board could not be folded again
after them, the answer is still `ok` with its results and adds
`board_error`, the reason, with an empty board, no replies and no counts;
the write stands. Repeating a call is safe: a raise without `key` matches an open or
answered item of the project with exactly the same summary, a raise with
`key` matches by key only and restates the item; an edit whose fields all
hold their values, a reopen of an item whose current round a reopen with
the same reason started, a close of a round already closed in the same
state and a checkpoint that would archive nothing new all answer
`already_recorded` and write nothing.

A closed item stays on the board until its `keep_until` day (UTC) has
passed, or until a checkpoint with its `checkpoint` label is declared for
the project after the close, or, with neither, for seven days; then it is
archived, and a reopen brings it back. An open item never closes by
itself. An open or answered item whose raising agent has written no board
record in the item's project for three days is marked `stale`; the mark
is derived when the board is folded and never written. A notice is never
stale: the mark says that an agent owes news on an item, and a notice
waits for no agent. It carries no mark on either page, in the session
start block or in the terminal listing, `stale` is `false` for it in a
read and in the web page's board document, the snapshot's `counts.stale`
leaves it out, and the change command's document holds no `stale` change
for it ([brain-store.md](brain-store.md#the-change-commands-payload)). An
ask edited into a notice loses the mark at the next fold. A machine that
still runs an earlier release keeps marking a notice stale on its own
pages until it is updated; no record differs between the two.

A write waits for the board lock, reads only the `pulse` stream of
`shared` (the board's refresh also reads the `settings` stream, for the
language), and normally appends its board records in one append. A close
that names an answer of the same call needs a second append, with the
answer's stored id; several such pairs can need further appends. The
board lock spans them, but the batch is not atomic. If a later append
fails, the committed records stand, the snapshot is refreshed and the
watch service is woken. The answer stays `ok`: committed changes keep
their outcomes, unwritten changes answer `not-recorded`, and
`partial_write` says "The batch was written in part; send changes at
indexes 2, 3 again." with the zero-based result indexes to resend.
A failure of the first append still throws and writes nothing. The
page's `/seen` and `/order` writers use a zero lock wait and answer busy
at once with `503` and `Retry-After: 1`; tool and terminal writes keep
their wait. No read or refresh appends a record; of the hooks only the session end hook
appends one, its `pulse-session-end`, and only for a session that has a
block of work lines on the board.

### Refusals

A call of the wrong shape fails as invalid parameters, naming the path
(`changes[0].project`), before the store is touched: an unknown property at
any level, a wrong type, a value outside its list, an empty or oversized
list, a property the action does not take (`rename` takes `letters` and
`quote`; an `answer` takes `item`, `text` and `change_text`), a change of
an item without `change_text`, `scope` with `tokens`, `numbers` (which
`tokens` replaced), or a write with neither `lines` nor `changes`. A
`lines.change_text` that is not a string is one too, and so is a
`spoken_text` or `lines.spoken_text` given to an action that takes no
change text, or one that is not a string. An
`op` other than `read` or `write` answers `unknown_operation`.

A call of the right shape is refused as a whole, in this order, for
`child-session`, `not-on-store`, `no-group` (an agent write with no
project), `busy` (the board lock stayed held past the store lock wait,
`OPEN_SECOND_BRAIN_LOCK_WAIT_MS`) and `incomplete-read`. A write whose
`lines` change the session's block without `lines.change_text`, or with
a sentence that breaks the rule of a change text, is then refused
`invalid` naming `lines.change_text`, with `index` `null`, before any
change is checked. Then the work lines and each change, in index order,
are checked against the board as
the earlier accepted changes of the call leave it, and within a change in
this order: the values (`invalid`, the deadline of a raised notice and a
blank summary among them), the token
(`unknown-number`, or `invalid` naming `number` when the spelling names
several items), the rules of the item as the change leaves it (`invalid`:
`waiting` and `meanwhile`, and the deadline and the kind of a notice),
the project (`other-project`), the state (`closed`,
`not-closed`), and last who ends a notice (`owner-ends-notice`, see
"Notices" below). So an agent of another project that edits the kind of
a notice is refused `invalid`, and one that closes it `other-project`.
Every refusal is collected, and a call with any refusal
writes nothing: `{ status: "refused", reason, message, owner_command?,
refusals: [ { index, action, number, reason, field, message,
owner_command? } ], board? }`, where `reason` is the whole-call reason or
that of the first refusal (`lines` first, with `index` `null`, then by
index) and `field` names the property; `board` carries the caller's compact
listing when the board was readable so the agent can retry on the current
board. A refusal whose way out is an owner's command names the exact
command to hand over in `owner_command` and repeats the same command at
the end of `message` (`owner-ends-notice`: `o2b brain pulse done <token> --as-owner`,
also naming the web page's seen control; `other-project`:
`o2b brain pulse move <token> <caller letters> --as-owner`, beside the `!` reply rule;
`adoption`: `o2b brain pulse adopt <key> <project> --as-owner`; quote or clear
refusals on `name` or `rename`: `o2b brain pulse name ...` or
`o2b brain pulse rename ...`). A refusal with no owner's way out has no
`owner_command` field. A refusal for a spelling that names several items
adds `candidates`, the ids of those items.

`incomplete-read`: tokens and outcomes need the whole stream, so when a
shard of the `pulse` stream of `shared` cannot be read whole, a write
is refused and its message names the shards and `o2b brain doctor`. A read
answers what could be read and adds `incomplete`, the partition-relative
paths of the shards it could not read; without that field the read was
whole.

A private region: every board record is written to `shared`, and the board
reads only `shared`, so a machine that holds only `shared` works the whole
board. A caller text that holds a `<private>` region or the placeholder
`***PRIVATE***` (an item text, an answer, a reason, a label, a work line,
and the verb's text and flags) is refused `invalid` naming the field before
any record is built, so no board write is ever sent to `private` or refused
for a missing partition.

### Tokens

An item is named by a token: its project's letters followed by a decimal
number of at most nine digits, `o2b4`; "Outside projects" has the single
letter `q` (`q3`). The
letters, two to four lower-case letters and digits, the last a letter,
are proposed from the project's name at its first write and are unique
over the board; `q` is reserved. A token splits at its last letter:
`o2b12` is the letters `o2b` and the number 12, `2ab4` is `2ab` and 4. A
number an item raised by 2.2.0 keeps (`12`, `2.1`) holds no letter and is
read as before.
The number is a counter per project: a raise takes the largest number
this machine has folded for the project, archived items included, plus
one, under the board lock, so a number is never reused. A token does not
change on close, reopen, archive, edit, sync, or a rename of another
project. No token holds a device id.

Two machines that raise in one project before they sync both claim the
same number. After the sync every machine folds the same result from the
record order: the earlier raise holds the token, and the other is shown
with the token it claimed and the mark "number is changing", and cannot be
answered by it. The first machine that folds the collision at a board
write appends a renumber giving it the next number; for seven days the
renumbered item is marked "was `o2b4`", and in that time `o2b4` alone
names both items, so a reply or a change by it lists both (each with its
current token, project, summary and raise time) and records nothing; the
owner's answer to the holder is then recorded by the item's id. After the
seven days `o2b4` names its holder plainly again.

Items raised by 2.2.0 keep their number (`12`, `2.1`) as their token and
answer to it; its displaced form `<number>@<device>` is accepted as input
and never shown. An item 2.2.0 numbered that lost its number to another
device's claim is shown with the number it claimed and the mark "number
is changing" until a board write appends a renumber giving it a token:
of the project its 2.2.0 group is adopted into, else of "Outside
projects" (`q3`); a write of its group's project does so, and for a group
no write adopted yet, any write. A number an item lost names it beside
the holder only for the seven days after the record that gave it another
number (that renumber, or a renumber 2.2.0 made), with the mark "was
`1`"; otherwise the plain number names its holder alone, and
`<number>@<device>` keeps naming the item that lost it. The tool, the verb and the prompt hook resolve a
spelling one way, over the whole board and before the caller's project is
compared, archived items and every former spelling (old letters, a
number before a renumber, a 2.2.0 number) included: a spelling that names
exactly one item is that item; one that names several lists them all and
selects none.

A project's letters change by the owner's command `o2b brain pulse
rename <old> <new>`, for any project, or by a `rename` change of an agent
of the project, its own or relaying the owner's words. Every item of the project, closed ones too, then shows the new
letters, the old spelling keeps reaching the same item, and the old
letters stay reserved to the project. Of two renames of one project made
on two machines the first in record order holds.

### Projects

The caller never names a project, an agent, a device or a session: no
argument at any level takes one. The server stamps them: the project from
its launch directory, the agent from the configured agent name, the device
from the device id, the session when the host exposes one. The project is,
in this order:

1. the linked project: the folder holding the nearest `.o2b-vault.json`
   that names the serving vault, where this machine made the link
   (a folder that is no repository too);
2. the repository: its root folder, and for a linked worktree the main
   repository, found by reading files (no `git` process).

Any other working folder belongs to the one group "Outside projects"
(letters `q`), shown last on the page unless the owner's order places it
elsewhere, also when empty. A folder name
alone is never a project. A server with no launch directory has no
project: it may read every project and may not write.

A project is a record with an immutable id, a name and letters; two
machines that write the same project before they sync each mint a record,
and after the sync every item of either belongs to the one project whose
record is first in record order. The groups 2.2.0 wrote carry only a key
made from a folder's name. The first write after the update from a folder
whose 2.2.0 key is such a group's key adopts it into what that folder is
now, a project or "Outside projects", with its 2.2.0 numbers; until then
the group is shown under its old label, after the projects and before
"Outside projects", and that folder's session takes it as its own: a
reply typed there is a reply in the item's own project, and the session
start block and `op: read` with the caller's scope show its open and
answered items. The owner is not asked to place anything.

The projects come in the order of their first appearance on the board,
or in the owner's order: the shared setting `pulse.project_order`, a list
of at most 64 ids (a project's id, `outside` for "Outside projects",
`old:<key>` for a group 2.2.0 wrote and nobody adopted) that the owner sets with
`o2b brain pulse order`, by dragging the chips of the web page, or with
`o2b brain settings set`. Every page, the verb and `op: read` show the
projects it names first, in its order, then the others in their order of
first appearance, then "Outside projects" unless named. The setting is
operator-only: `brain_settings` refuses it to an agent
(`operator_only_setting`), every reader ignores a record of it that
another authority wrote, and the program and the write gate refuse an agent's shell run
of `o2b brain pulse order` and of `o2b brain settings set` or `unset` of
`pulse.project_order`.

A project may carry a display name, the entry `<key> <name>` of the
shared setting `pulse.project_names`: every human reader shows it in place
of the key (the Markdown heading, the web page, the listing, the session
block, the prompt hook's lines), and every answer keeps `project` and adds
`project_name` beside it (the read groups, the replies, the items read by
token, the trigger payload's changes and line changes; `null` without a
name, for a 2.2.0 group and for "Outside projects"); a write answer adds
`project_name` beside `group`. A name is never an address. The owner sets
it with `o2b brain pulse name`; an agent relays the owner's naming of its
own project with a `name` change, `{ "action": "name", "name": "My App",
"quote": "call this project My App" }`: no project property and no clear
(a clear is the owner's command). The change is checked in this order:
`name` 1 to 64 code points after trimming and `quote` 1 to 400
characters; the caller's group (a session in "Outside projects" is
refused `invalid` naming `name`); the quote, which must stand in an
owner's own turn of the calling session, as a relayed `rename`'s does,
and the trimmed name must stand as written (NFC only) both in `quote`
and in that turn as the owner typed it, so a link, emphasis, a code
span or other inner spaces the quote check reads past do
not pass, else `invalid` naming `quote`; the
rule of a name and its private region, else `invalid` naming `name`. The
name in force again answers `already_recorded`. Several `name` changes of
one call are each checked against the name the earlier ones staged: one
equal to it answers `already_recorded`, every other passed one
`recorded`, and the last one recorded is the name that holds. The entry
records, one for each recorded change in call order, with human authority
and the agent's name, are appended after the call's board records; a
name another device set since the call was planned answers
`already_recorded` there, and the rest of the call's names are still
appended; when that append fails after a board record of the call was
written the answer carries `name_warning` and
the board records stand, and with no such record the call fails or is
refused and records nothing. The server reads the session's log only for a write
that holds a `name` or a `rename` change. Like `pulse.project_order`, the
setting is operator-only and the fold rejects every record of it that
another authority wrote.

The first write of an agent from a folder that resolves to no project
binds that folder's 2.2.0 group into "Outside projects" for good. While an
item raised under 2.2.0 with that key is open or answered, wherever it is
shown now, such a write of any shape (changes, lines only, a close only)
is refused whole, `invalid` naming `adoption`, with a text in the board
language that names the counts and the owner's command
`o2b brain pulse adopt <key> <project> --as-owner` (or `q` for the project); nothing is
written, the language seed included. Reads are never refused.

An agent may edit, close, withdraw and reopen only the items of its own
project (`other-project` otherwise); it may record the owner's answer by
an item's id on an item of any project. A caller below local reach reads
every project and every token and writes to the server's project under
the same rules; its records carry the agent of the token its transport
resolved, else the server's agent, and no session.

### Replies

A line of the owner's message that starts with `=` and an item token
(`=o2b4`, or the number of an item raised by 2.2.0, `=12`) is a reply to
that item. It has one of three forms, and what it asks of the agent
depends on whether the session is in the item's own project:

| The owner types | In the item's own project | In another project's session |
| --- | --- | --- |
| `=o2b4 <text>` | the reply: the agent reads the item with `op: "read"` and `tokens`, acts on it, records the answer on the item and closes it | nothing is recorded: the agent tells the owner that the item belongs to its project, and names the two forms below |
| `=o2b4 ?`, or `=o2b4` with no words | the item is shown; nothing is recorded | the same |
| `=o2b4 ! <text>` | the same as `=o2b4 <text>` | the agent records the owner's words as the answer, with an `answer` change naming the item's immutable id and its `change_text`, and does no work on the item and no close: those stay with the item's project |
| a token no item has, or one that names several items | the agent is told that no item has it, or given the list of the items; nothing is recorded | the same |

`?` and `!` are marks only when white space or the end of the line
follows them, so `=o2b4 ?why` is a reply whose words are `?why`; a `!`
with no words after it has nothing to record and shows the item. Only a
`!` the owner typed is insistence: a repetition of a reply, or an agent's
own inference that the owner would want the answer recorded, never is. A
closed item takes no answer, so an insistence on it from another
project's session records nothing, and the owner is told to reopen it in
its own project first. The handshake instructions of every scope carry
these rules, for hosts whose hooks do not run. An answer the owner gives
with `o2b brain pulse answer` puts the item in the state `answered`, and
the agent of its project finds it under `replies` in the answer of its
next read or write (the newest owner answer of the item's current round,
cut to 400 characters) until a close settles the round; an answer
recorded through `!` from another project's session reaches it the same
way.

On a host with hooks the prompt hook `pulse-reply` names the item for
the agent: for each distinct reply line (a token and a form; lines inside
fenced code blocks and lines starting with `>` are none) it injects one
fenced line with the item's token, kind, state and project, its summary
(cut to 300 characters) in quotation marks after the fixed label
`summary` (one line, every quotation mark of its own made a single quote,
so the item's text reads as data and cannot stand as an instruction of its
own), and then what the form asks: to act, record and close; to show the
item and record nothing; or, for `!` in another project's session, to
record the owner's words by the item's id with a change text and to do no
work and no close. A declared child session writes no board: there the line
names the item and says, for each form, what the child puts into its report
and when nothing is to be recorded. Otherwise it says that the token belongs to another
project and that nothing was recorded, naming `=<token> ?` and
`=<token> !`, that no item has it, that the item is archived, or lists the
items a spelling names when it names several (at most five, each with its
current token, project, summary cut to 80 characters and raise time, then
how many more the tool lists). The hook resolves from the snapshot's index
of spellings, so it reads no stream; while no index file stands beside a
snapshot of the previous build and no rebuild is possible yet, it
resolves from the snapshot's own items, as the previous build did. When
the refresh lock stays held past the hook's budget and no usable snapshot
is on disk, it folds nothing and injects one line saying that the board
could not be read just now and that the agent reads the item with
`brain_pulse` before acting on the owner's line. A prompt that holds no
reply line at all is given the notice rule's turn reminder as one line,
in English ("A significant outcome this turn (a merge, a
release, a verdict, a failure, a published task, a changed decision)
goes on the pulse board before the turn ends: raise or update its notice
with `brain_pulse`, one current notice per subject."), followed by the
ask rule's sentence, a fixed English text like every fixed word
("An ask to the owner exists only as an item: never end the turn waiting
for the owner's word without one; decide, do and report what is
reversible and inside the ordered work."), so an outcome or an ask of a
later turn, where the server instructions are no longer in sight, still
reaches the board; the setting `pulse.turn_reminder` off takes the line
away. Its lines are English; the reminder ends with the one instruction
on the language of the board's texts, which names no language ("Write
every text on the board in the language you speak with the user, or one
they ask for."). The reply context names no language.

The hook reads at most five reply lines of a prompt and keeps its whole
context within the host's budget, so the host never cuts it. The lines
are chosen and given their room in the order of survival: an insistence
and a reply first, a show next, a token that names no item last. A line
that does not fit its share lists fewer candidates or a shorter summary,
never losing its instruction or an item's id; a line that cannot fit at
all is not read, nor is any line after it in that order. The lines come
in prompt order, and when any reply line was not read the last line says
how many and asks the agent to have the owner send them again.

The spelling must be one the resolver accepts (a token with a number of
at most nine digits, a 2.2.0 number, or its displaced form
`<number>@<device>` as input), followed by the end of the line or white
space, so `=1.0`, `=o2b4x`, `=o2b4!do it` and a token with ten digits are
no replies. Lines split on line breaks with a trailing carriage return
removed, so a prompt with CRLF line ends works. The hook appends no record
and never blocks the prompt.

Text the owner pastes into a message without a fence or a quote mark
cannot be told from text the owner typed in what the host gives the hook:
a pasted line that starts with `=` and a token is read as a reply, in its
form, a `!` included. Put pasted board text in a fenced block or on
quoted lines.

### Rounds

An item moves through `open`, `answered` (the owner answered and no close
came after), `done` and `withdrawn`, and keeps every answer. A reopen,
with its reason, names the close it reopens and starts a new round; it is
accepted only while the round is closed and once per close, so a round is
never reopened while an owner answer waits. Every close, owner answer and
reopen belongs to the round that is current at its place in the store's
order, whatever round its writer saw. An agent's close stamped with an
earlier round than the current one was written before its writer saw the
reopen: it is not applied, and the new round stays open. Within a round the
owner's close beats an agent's, so no stale agent write undoes it.

What the rule cannot do: the store orders records by their clock, so an
owner's answer or close from a device whose clock runs behind can order
before a reopen written earlier in real time. It then lands in the earlier
round and cannot be told from an answer given before the reopen. It is never
deleted: it stays among the item's answers under that round, and a read by
number shows it.

### Notices

A `notice` is the item for an outcome the owner should know and need not
answer. It is counted as news, apart from what waits for the owner, and
the web page lists a project's open notices in a block of their own
([pulse-web.md](pulse-web.md)). A notice differs from an ask in these
rules, all of them rules of the writer:

1. It takes no `waiting`, no `meanwhile` and no `deadline`. A raise of a
   notice with a `deadline` is refused `invalid` naming `deadline` ("a
   notice carries no deadline"). So is an edit that names `deadline` or
   `kind` and leaves a notice with a deadline: an edit that sets one, and
   an edit that turns an item with a deadline into a notice without
   `deadline: null`. A notice an earlier release recorded with a deadline
   stays as it is: it can be edited in its other fields, restated by its
   key and ended, a read by `tokens` and `o2b brain pulse show` still show
   the stored date, and no listing shows a deadline for it.
2. Only the owner ends it. An agent's `close` of a notice whose state is
   not `answered` is refused `owner-ends-notice`: `owner_command` holds
   `o2b brain pulse done <token> --as-owner` (and the message ends with it and also
   names the seen control on the pulse page). The message tells the agent
   to correct a wrong notice with `edit`, to replace it by raising or
   editing its successor with `replaces`, and notes that an
   answer is recorded only with the owner's own words.
3. No agent withdraws it. An agent's `withdraw` of a notice that is open
   or answered is refused `owner-ends-notice` with the same `owner_command`
   (`o2b brain pulse done <token> --as-owner`) and seen-control guidance: a correction
   by `edit` stays visible until the owner has read it, a replacement uses
   `replaces` on its successor, and a plain withdrawal would remove
   what the owner has not read.
4. One current notice per subject, via `replaces`. A `raise` or `edit`
   may carry `replaces`, a list of 1 to 10 tokens of open, unanswered
   notices of the same project (judged inside the locked write, before
   the batch's own changes). A keyless raise matching an open item by
   summary validates `replaces` against that item and applies a valid
   replacement as an edit. The successor may be a `notice` or an ask
   (`question`, `approval`, `action`). One record carries the whole
   replacement: the successor's own `pulse-raise` or `edited` record
   holds the predecessors' ids in `replaces`, with no separate withdrawal
   record per predecessor. The fold applies each claim in merged record
   order: an eligible predecessor becomes `withdrawn` (`replacedBy` the
   successor, agent authority, at the record's time) and enters the
   successor's frozen history (`summary`, `details`, `replaced_at`,
   `token_at`), untouched by later edits, reopens, moves or retention;
   ineligible claims are recorded in `replacesLost` so concurrent devices
   converge. A read by `tokens` returns `replaced_by` and `replaces`.
   A named notice that had ended without a successor, which is what the
   owner's mark as seen does, refuses nothing: once every token was
   checked it is left out, stays as it was, and stands in the result under
   `already_ended`. An edit or a repeated raise that comes to nothing else
   writes no record and answers `already_recorded`.
   Every refusal is atomic for the whole batch and carries the compact
   listing built from the board folded inside the lock:
   unknown, ambiguous or other-project tokens use their usual reasons; a
   non-notice or an answered notice is `invalid` naming `replaces`; a
   predecessor another item replaced is `closed`, naming that item and
   directing the agent to read it in full and retry, and one an earlier
   change of the same batch ended is `closed` too; naming the successor
   itself, a duplicate token in the batch, an empty list or more than ten
   tokens is `invalid` naming `replaces`. An ask whose held `replaces`
   history is non-empty inherits the owner-ends protection while unanswered
   (`owner-ends-notice`, message naming the owner or editing it into a
   notice); editing it into a notice is allowed, after which the notice
   rules hold.
5. A notice the owner reacted to can be closed by an agent of its project.
   The state `answered` is the one every reader shows: the owner's `o2b
   brain pulse answer`, or the owner's reply by token that an agent
   recorded with an `answer` change naming the item's id. Both changes
   may stand in one call, the answer first. The writer cannot check whose
   words an `answer` change carries, so the rule stands in the
   instructions and in the refusal: an answer is recorded only with the
   owner's own words. An answered notice leaves the news and stands with
   the answered items until it is ended.
6. It keeps its kind. An edit, or a restating raise, that changes the
   kind of a notice is refused `invalid` naming `kind` ("a notice keeps
   its kind: raise what you need from the owner as a new item"); without
   this rule a notice could be turned into a question and closed. An ask
   may still be edited into a notice, under rule 1.
7. An agent of its project may edit it, and a reopen is as for every
   item: a reopened notice is open again and only the owner ends it.
8. A `key` restates one occurrence, under the rules of an edit, and may
   carry `replaces`. A changed conclusion on the same subject is a new
   item that names its open predecessors in `replaces` and carries over
   every fact that still holds; unrelated outcomes stay separate notices.
   A raise without a `key` whose summary equals that of an open or
   answered item writes nothing, so two occurrences of one outcome need
   summaries that differ, for example by naming the release.
9. It is never stale (see "Writing the board" above).

A close of a notice that is already `done`, and a withdrawal of one
already `withdrawn`, answer `already_recorded` as for every item. The
owner's terminal commands (`answer`, `done`, `withdraw`, `reopen`) work on
a notice as on every item. The rules hold where a change is written: the
fold rejects no record for them, so machines of two releases show the same
items in the same states, and a machine that still runs an earlier release
writes by its own rules until it is updated.

### Who writes

`brain_pulse` writes with agent authority. `o2b brain pulse` writes
with the owner's: every `o2b` run other than the MCP server and the import
verbs is an operator's run, and a shared setting written through the CLI is
the owner's, so the verb keeps that rule, may change any item, and has no
group rule. The program runs a writing subcommand only when something shows
that the owner makes the call, a terminal of the owner's or the owner's
statement `--as-owner`, or when the brain is a scratch one
([The owner's commands](cli-reference.md#the-owners-commands)). An agent
writes the board with the tool, and the instructions of every scope say
that no agent runs `o2b brain pulse answer`, `done`, `withdraw`, `reopen`,
`checkpoint`, `rename`, `name`, `order`, `adopt` or `move`, or `o2b brain
settings set` or `unset` of `pulse.project_names` or `pulse.project_order`,
from a shell, nor posts to the pulse page, whose two writes (the order of
the projects and a notice marked seen) carry the owner's authority too.

When the board needs a change that is the owner's alone (ending a notice,
moving an item to its project, adopting a group, naming or ordering
projects), do not stop at saying you cannot: give the owner the exact
command to type, with the token and the project filled in. Each works at
the owner's terminal and behind a session's own shell prefix (in Claude
Code `! o2b ...`), where a command has no terminal; `--as-owner` is the
owner's word, never an agent's.

| Owner-only change | Command or control |
| --- | --- |
| Answer an item from a terminal | `o2b brain pulse answer <token> <text> --as-owner` |
| Close an item or end an unanswered notice | `o2b brain pulse done <token> --as-owner` (or the seen control on the pulse page) |
| Withdraw an item | `o2b brain pulse withdraw <token> --as-owner` |
| Reopen a closed item | `o2b brain pulse reopen <token> --reason <text> --as-owner` |
| Declare a project checkpoint | `o2b brain pulse checkpoint <label> --project <letters\|key> --as-owner` |
| Change the token letters of a project other than the agent's own | `o2b brain pulse rename <old> <new> --as-owner` |
| Set or clear a project's display name | `o2b brain pulse name <project> --as-owner -- <name>` / `o2b brain pulse name <project> --clear --as-owner` |
| Set or clear project display order | `o2b brain pulse order <project>... --as-owner` / `o2b brain pulse order --clear --as-owner` |
| Adopt an earlier-version group into a project | `o2b brain pulse adopt <key> <project\|q> --as-owner` |
| Move one item to another project (or Outside projects) | `o2b brain pulse move <token> <project\|q> --as-owner` |

A child session or a subagent never writes the board: it puts outcomes and
questions for the owner into its report. A process whose environment sets
`OPEN_SECOND_BRAIN_SESSION_ROLE=child` is not offered the tool
([The tools of a child session](#the-tools-of-a-child-session)). Under a
profile that lists it, and through the verb, every write is refused
`child-session`, writing nothing, and its reads work; a
relayed `rename` is such a write, and a subagent's is denied by the
pre-tool hook below, since the server cannot tell a subagent's call from
its session's. Where the server sees that variable depends on the host:

1. Claude Code gives its MCP servers the session's whole environment, so a
   child session's write is refused in the server.
2. Codex gives an MCP server only a fixed list of variables unless the
   server's `env_vars` names this one; without it, the instructions hold
   the rule.
3. On grok, opencode, Hermes and OpenClaw the refusal holds wherever the
   server or the verb inherits the variable; elsewhere the instructions hold
   the rule.

The pre-tool hook `pulse-gate` below also tells a main session of the variable:
one line without a decision, once per session, when a shell call starts an
agent host headless without naming it.

The hook half of the gate is the pre-tool hook `pulse-gate`, in a
`PreToolUse` group of its own whose matcher names the board tool and the
shell tools (`(^|__)brain_pulse$|^(Bash|exec_command|shell)$`). It
checks the tool name itself, then denies a `brain_pulse` write when
the payload marks a subagent (`agent_id`) or the hook's environment sets
the child role, and a shell command any segment of which runs a writing
subcommand of the verb, from any agent, the main thread included.
The gate refuses what is certain: a command of the owner written out in
the text of the call. Segments split on unquoted `;`, `&`, `|` and line
ends; subshells, groups, command substitutions, keywords such as `then`,
launchers such as `env`, `nohup` and `sudo`, variable assignments (an
empty one included), package runners such as `npx`, quoted words and a
`bash -c` or `eval` inside the command are seen, and an argument array
that starts a shell with an option cluster holding `c` is read as its
script. The program may be computed (`"$O2B" brain pulse done 5`); the
words of the command itself may not: a call whose words the shell
computes (`o2b $c`, `"$@"`, a loop over a list) passes the gate, and so
do a script file, an alias and a shell function, because the program
reads the exact words and refuses the call by itself. Reads, the verb
named only as data in an argument (`echo "o2b brain pulse done 5"`)
and every other command pass with no output. The gate also refuses a
command that holds the owner's statement `--as-owner` together with the
name of the product, wherever it stands, so that no agent makes that
statement in a command; a search for it with `git` or `grep`, a text
that is only printed, and the body of a here-document that is data
pass. Denied though they may be harmless: a line of a here-document that
starts with a written-out command of the owner, even as data, and a
command too long or nested too deeply to be judged in time, with that
reason. The answer of a refusal names the words that were read as the
command and their line, and no other text of the command.

What the two checks hold together, and what they do not: they stop an
agent's mistake and overreach, not a process of the same user that sets
out to pass as the owner. Open are an agent that takes `--as-owner` from
a file or builds it from pieces, one that types into a terminal of its
own (a host whose agent works in the person's own terminal and gives its
commands no name of its own included), an older copy of the product,
which does not check, and a program that writes the files of the store by
itself. Each such record carries the machine it came from, and the owner
can answer over it.
A subagent's start context does not name the board: one line says that outcomes,
findings and questions for the owner go into its report. Per
host: Claude Code runs the gate for both cases; the generated Codex hook
file carries it for `exec_command` and `shell`, though whether Codex
reports and honours those calls is not established; grok runs it in its
matcher-less group, where only the tool case and the child role can fire;
opencode relays it for `brain_pulse` only; Hermes and OpenClaw have no
hooks. Where a hook does not run, the instructions hold the rule
(`hooks/README.md` has the details).

Since 2.4.0 the gate also denies, for every agent, the main thread
included, a shell call whose command text names an address of the page's
write routes: a colon, a port from 7857 to 7866 (the page's default port
and the nine it moves to) written with any number of leading zeros and
not followed by a digit, any run of characters
that are neither white space nor a quote, then `/seen` or `/order`, not
followed by a letter, a digit or one of `_`, `-`, `.`, `%` and `/`. The
text is the one the gate reads for the verb, with the body of a
here-document it holds to be data left out, and it is matched as one
string with no shell parsing, as it is and as a copy from which every
backslash-newline pair and every single and double quote character is
removed, a match in either denying. So the address is found whatever client
holds it (`curl`, `wget`, a runtime's one-line script, a Windows shell);
the rule names no host and no method, and a `GET` of those paths, which
the page answers `405`, is denied too. The reason reads "A post to the
pulse page (the order of the projects, a notice marked seen) records the
owner's own authority: only the owner writes through the page." Every
read of the page passes (`/`, `/board.json`, `/events`, `/health`, the
manifest and the icons), and so does any address on another port. Not
seen, and held by the instructions ("nor posts to the pulse page"): a page
on a port outside that range, a published host name written without the
port, an address the shell computes when it runs, a script file written
earlier and run later, a client that takes the address from a file or from
standard input, a client that writes the request itself on a socket it
opens (`nc`, bash's `/dev/tcp`), an address the client rewrites by its own
options (`--connect-to`, `--resolve` with another port, a proxy option),
where the command names another address, a browser automation tool, a
proxy or a port forward to
the page, and a host whose pre-tool hook does not run or does not see
shell calls. Denied though they write nothing: a command that names the
address only as data (a search pattern, an `echo`, a commit message), and
a call to another program of the machine that listens on one of the ten
ports and has a route that ends in `/seen` or `/order`.

A stray write costs one item with its author on it, and a stray shell run
of the verb one record with the owner's authority, which the owner sees
with its device and can reopen or answer over; nothing stricter is built.

### What the agent needs from the owner

The instructions of every scope that registers the tool say, right after
the reply rule, the ask rule in both halves (defined once in
`src/core/pulse/ask-rule.ts`): "Raise every question, approval or action
you need from the owner as an item with brain_pulse before your turn ends,
and name its token on the chat line that asks it. The owner reacts only to
the board: a chat-only ask does not exist, so never end a turn waiting for
the owner's word without that item. Decide, do and report what is
reversible and inside the ordered work." So the board, not the chat, holds
what an agent waits for, the owner answers each by its token, and no item
on the board means nothing is asked: the agent decides and proceeds.

**The boundary.** The same instructions (on Claude Code those of the writer
server alone) say what an item is for, in the part that follows: "An item is for what is the owner's: an irreversible or
outward step, new scope, a real ambiguity. Raise one holding up part of the
work as continuing, with your assumption; blocked only when no safe work
remains." The descriptions of `op`, `waiting` and `meanwhile` of
`brain_pulse` say the same where the choice is made ("blocked only when no
safe work remains, else continuing with meanwhile"; "what you do meanwhile
and on which assumption"), its description says "a chat-only ask does not
exist", and the brain-memory skill and the aider context template carry
the full wording with its examples (deleting data, a merge, a release, a
deploy, a message to a third party). The rule for child sessions ends with
the parent's duty: a child or a subagent puts outcomes and questions for
the owner into its report, "which its parent raises or decides". A read answer of
`brain_pulse` repeats the rule in one line, its `note`, for a host that
runs no hook. These sentences of the ask rule, the reminder of each turn,
the block's footer clause and the end-of-turn message are fixed English
texts, like every fixed word of the board.

**The notice rule.** The next sentences of the instructions say when an
outcome goes on the board though nobody asked for it:

> Promptly raise a notice for a confirmed merge, deploy or release, acceptance verdict, material failure, published task or pull request, changed decision or comparable outcome the owner should know without opening the chat: one short line, result first, rest in details. Use replaces when updating open notices on the same subject; keep all facts still true and unrelated outcomes separate. Routine progress (edits, commits, green checks, retries) goes to work lines, never a notice. An outcome that also needs the owner's decision is one ask led by the result, not a notice.

The rule is a test with examples, not a closed list. It is defined once,
in `src/core/pulse/notice-rule.ts`, and every surface that carries it is
rendered from that definition: the instructions of every scope, the
description of `brain_pulse` ("Pulse board: outcomes the owner should know
(notice) and requests to the owner; ..."), the description of its `kind`, the
footer of the session start block and the description of `brain_note`.
`brain_note` writes the brain log, which is private memory the owner does
not read on the pulse board; its description says so and says "An outcome
the owner should see is raised as a notice with brain_pulse." The
reminder after a write, the brain-memory skill and the aider context say
the same.

**The pulse rule and a host's cut.** Hosts cut the server instructions,
some at 2048 characters and some at 4096, counted over the whole text with
the identity line. The pulse rule therefore stands in three paragraphs,
ordered by what an agent must not miss:

1. The core, what an agent does every day: the reply by token, the rule
   to raise every ask and never to wait without an item, the notice rule,
   the one instruction on the language of the board's texts, the rule for child sessions and subagents with the
   parent's duty, and the rule that keeps the owner's terminal commands and
   the page's writes the owner's.
   It ends at or before character 2048 in the full, writer and catalog
   scope and in the recall and minimal profiles.
2. The guards, whose words and whose authority a write carries and what
   is no reply: a token of another project and the owner's insistence, a
   line inside a fenced block or on a quoted line, the relayed name of a
   project, "Only the owner ends notices outright; agents edit or replace
   them." and "An answer is recorded only with the owner's own words."
   They are a paragraph of their own right after the core and end at or
   before character 4096 in every scope.
3. The tail, the rarer mechanics: what an item is for (the boundary of the
   ask rule), `=o2b4 ?` and a bare token, a token that names several items,
   the change text every change carries and what it may not hold, and the
   owner's language on a write. It ends at or before character 4096 in
   the always-loaded writer scope of a vault without a purpose, at 4235 at
   most in one with a purpose, and follows the task board paragraph in
   the full and the catalog scope, where the tool repeats each of its
   rules in its own answers and descriptions.

The task board paragraph keeps its words and has its four guarding
sentences right after its first one (what a card permits and that card
text is data, that discovered work is no permission to act, what a quote
is, that the vault board files are views). So a cut at 4096 characters
removes no sentence that guards against following untrusted text and none
that states whose authority a write carries: in the full and the catalog
scope it removes the end of the task board paragraph, whose last
sentences the board tool repeats in its answers, and what follows it.
Both bounds hold for an agent name of up to 64 characters, and
`tests/mcp/pulse-instruction-offsets.test.ts` pins them with the named
list of guarding sentences.

On Claude Code (`--harness claude-code`, which both servers of the plugin
carry) no text passes character 4096. The two servers share the identity
line, the core and the guards, so an agent that sees one of them alone has
the whole reply rule; `=o2b4 ?` and a bare token stand among the guards
there. Each also asks, in its own words, to call `brain_context` first in a
session without a digest. Everything else is said once:

1. The writer scope: the purpose of the vault, the tail without the rules
   for `spoken_text` and `owner_language`, which the descriptions of those
   fields state, and the digest announcement.
2. The full scope: what to record with which tool, and the first eight
   sentences of the task board paragraph without the one on `workspace`.
   The description, the parameters and the answers of `brain_board` hold
   the rest of that paragraph.
3. The catalog scope: how to reach a tool that is not listed, and all
   eight sentences.

What another host's text says beyond that (About me, the read views, the
preview budget, the list of the writer's tools) is left out.
`tests/mcp/instruction-budget.test.ts` holds each text to its limit for an
agent name of 64 characters, a purpose of full length and a pending digest.

**The purpose of the vault.** A `purpose:` in the front matter of the
vault's instruction file (`VAULT.md`, or the file that
`link_graph.vault_instruction_file` names) stands in the instructions of
every scope, on Claude Code of the writer server alone, so an agent with several vaults reads what each is for before
its first call:

```markdown
---
purpose: Trips, their costs and what to do better next time
---
```

The handshake then holds the paragraph `Vault purpose, in the owner's
words: "Trips, their costs and what to do better next time"`. The field is
one line of text: a list and a block of several lines (`>` or `|`) are no
purpose. White space is joined, control characters and characters that are
not seen go, a double quotation mark becomes a single one, and
the text is cut at a word after at most 110 characters. It is a quotation
from a file, not a rule. The file is read at every handshake; without a
purpose, and when the file cannot be read, the instructions are the ones of
a vault without the file; `brain_context` tells a local caller why it could
not be read. A server that defers its instructions sends no purpose. Below local
reach a file the caller may not read gives none, a private region is not
shown, and a path of the host is shown as in the answers of the tools; a
purpose that holds such a path and characters that are not seen is not sent.
With `expose_host_paths` paths stay as written.

The paragraph stands right after the guards of the pulse rule, so a host that
cuts at 2048 characters does not show it. Where `brain_pulse` is withheld it
keeps its place without those paragraphs before it, and such a host shows it.
Every guarding sentence still ends at or before character 4096 with a purpose
of full length. On a host other than Claude Code two things move for that.
In the catalog
scope the heading and the paragraph on substitute workflows stand behind the
task board. In the writer scope a cut at 4096 can take the last sentences of
the tail, on the spoken text and `owner_language`, which the schema of
`brain_pulse` holds as well.

**The shell bridge.** `o2b tool-call brain_pulse` calls the tool with the
shell's working folder as the caller's folder and the session that
`OPEN_SECOND_BRAIN_SESSION_ID` names, so a raise run from a project folder
lands in that project under the agent's authority and the answer names its
token; without the variable the items are accepted and work lines are
refused naming `session`. `brain_pinned_context` and `brain_context` get the
folder too, and with it the note and the rules of its project. Every other
tool of the bridge keeps running with no working folder. The pre-tool hook `pulse-gate` denies a subagent's or a
child session's shell call of `o2b tool-call brain_pulse` whose effective
`op`, read with the bridge's own flag grammar and value decoding
(`--tool-arg op=write`, `--tool-arg=op=write`, `--tool-arg 'op="write"'`,
a JSON string with escapes, the flags before or after the tool's name,
the last `op` kept; inside a Windows shell coarsely, any `op=` value that
can reach the bridge as `write`, in either order), is `write`, through the
same command matcher as the owner's verbs (launchers, `env`, shells to a
depth of three, and an entry file of the product, `src/cli/main.ts` or
`src/cli/deps-bootstrap.ts`, run by `bun` or `node`); a read through the bridge passes, and a main session's
call passes. That is the reach of a pre-tool gate, not a guarantee: it
sees the command an agent types, not what a script file, a wrapper or a
variable expansion runs. The hard stop for a child session is the
handler's own refusal (`child-session`), which holds through the tool and
the bridge with no gate at all; a subagent shares its session's
environment, so only the gate and the instruction stand in its way. The
bridge builds the tool's arguments with no prototype and refuses an
argument named `__proto__`, `constructor` or `prototype` (exit 2), so a
key the gate does not read as a write never reaches the handler as one.

**The end-of-turn ask check.** The Stop log guardrail's hook also checks
the final message of a person's main session: each line outside fenced
code (a fence found after any indentation and list markers) and quoted
lines that ends with `?` (inline code spans removed, found per paragraph
as CommonMark finds them: a run of backticks is closed by the next run of
its length, on its line or a later one, and a run with no such closing run
is text; each line is judged by its own text outside the spans, so a
question mark inside a multi-line span asks nothing and each span closes
on its own; the closing marks `*`, `_`, quotes, `)` and
`]` stripped, and the token references at its end set aside), or that
holds a `=` token anywhere after a question mark,
must name, on that same line and as a whole word, the token of an open
or answered item whose kind is `question`, `approval` or `action`. The
token of a notice covers no question: a notice is news and asks the owner
nothing, so a line that names only a notice, open or answered, is
uncovered like a line with no token, and a line that names a notice and
an ask is covered. A token written after the question mark (`Keep it? =o2b4`,
`Continue? Item =o2b4.`) is that line's token and is checked like any
other, so an invented or closed one leaves the line uncovered. When a
question line names no such token, the turn continues once: on Claude
Code as `additionalContext`, shown in the chat as a "Stop hook says"
line, elsewhere as `decision: "block"`. The
text names at most three such lines, says that they name "no pulse item
that asks the owner (a notice asks nothing)", and names two ways and no
third: "Raise each with brain_pulse and name its token on that line when
it is the owner's (an irreversible or outward step, new scope, a real
ambiguity); otherwise take the decision yourself and do the step now.
Never finish waiting for the owner's word."

**The other half: a turn that waits with no item.** The rule has a second
half, no item on the board means nothing is asked, and a line such as
"Waiting for your word" or "Say do the pass and I will" has no question
mark. The check therefore gates itself first on facts that read no prose,
and stays silent when: this turn raised or edited an ask, as the board's
answer in the transcript confirms it (the turn's `brain_pulse` writes, and its writes
through the shell bridge `o2b tool-call brain_pulse`, whose printed MCP
envelope is unwrapped to its `structuredContent`, read in order: an item
the turn raised or edited counts when, after the turn's last accepted
change to it, its result's `kind` is a question, an approval or an action
and its `state` is open or answered; a refused write, a result marked an
error, a call with no result, a notice, an item the turn closed or
withdrew last and an answer with no kind or state count for nothing) and
the board's snapshot, which every accepted write refreshes, still shows it
open or answered (an ask you closed or withdrew from elsewhere before the
turn ended no longer counts); the session
already holds an open ask of its own (the snapshot names the session that
raised each item); or the payload lists background work still running
(`background_tasks`, which Claude Code and Grok Build send). Then, where
none of that holds, no question line was uncovered and the last line of
the closing prose names no ask's token, a decision model may judge: with a decision model enabled,
the `pulse_ask` use (on by default where an enabled decision model may
enforce: a calibrated provider, or an uncalibrated one only with
`decision_model_allow_uncalibrated`; it never enables one;
`decision_model_uses: "pulse_ask:off"` turns off this model path alone,
`pulse_ask_check_enabled: "false"` the whole check)
receives the closing prose of the answer (its last 600 characters) and
the head of the owner's last message from the transcript (400 characters; on
Claude Code none when the turn was started by the host, a compaction or a
background task's notice, and system reminders removed; on Codex none when
the turn was started by a goal; a host whose transcript does not mark such a
turn is not told apart). Both are prepared
only when the model is to be asked, by linear scans with no backtracking,
and a text longer than 262,144 UTF-16 code units is not read at all (nothing
is sent). The preparation fails closed on doubt: it sends only a text in a
small grammar, read on the original lines before anything is removed, so a
removal can never create structure. A fence line stands at most three
spaces in, behind no list or quote marker, with three or more backticks or
tildes; an opener is closed only by the next line of its mark, as long or
longer, alone, at its own column. Private markers pair in order outside
fences, hold no backtick, and leave no fence-like run behind when removed.
In a paragraph every backtick run is closed by a later run of its length,
no backslash stands before a backtick, and no `<` opens a tag, a comment or
a declaration. Anything else (an unclosed or nested fence, a fence-like
line inside a fence, a line left of its fence's column, a fence behind a
marker or four columns in, an escaped or unmatched backtick, a private
marker without its pair, markup) sends nothing: no request is made, and the
question-mark rule alone decides, as with no decision model. For a text in
the grammar, `<private>` regions, fenced code, every line indented four
columns or more (one column of the white space after a list or quote
marker, a tab's included, belongs to the marker), quoted lines and the
lines after a quoted line up to a blank line or a fence (they may continue
the quote) are removed; every paragraph loses its inline code (an item
token alone in a span kept). The lines after a line that ends with a
label (the redactor would hide a word set after it) are removed up to a
blank line: they are its value, wrapped or not, and the label keeps a
placeholder as its value. The redactor then reads the text twice:
first as its paragraphs stand, line breaks and indentation kept, so a
value ends with its line and a block of indented value lines is hidden
whole (a quoted value that never closes keeps an unfinished placeholder,
and the lines indented under a value this read hid, never a placeholder
the text itself holds, are dropped, so neither leaves the rest of a value
standing once the lines are joined); then,
every paragraph made one line, in exactly the form that is sent, so a
label and its value parted by a line break are read together.
Every
sanitising step runs on the whole text before any cut; the cut only
shortens text already sanitised. The token check reads the closing line
whole, before the cut. A text with nothing left sends nothing. A
configured vault that cannot be examined (its folder gone, or the machine
config unreadable) keeps its decision-model opt-out: nothing is sent for
it, and the question-mark rule still runs. It answers one
question: does the answer withhold a step until the owner's word, or ask
the owner to choose or approve? At or over its threshold (`wait_min`,
0.6) the turn continues once, where the use runs in `enforce`, with a
text of the same two ways, saying that the answer withholds a step or asks
the owner to choose or approve; in `shadow` the verdict is recorded and
changes nothing.
A timeout, a failure, a refused egress or a probability under the
threshold give nothing: the model only adds to the question-mark rule and
never replaces it. With no decision model nothing guesses from a list of
phrases, and an ask without a question mark is still missed there.
Each hit is written, best effort, as one line in the device-local hook
audit (`pulse_ask_check`; the vault's when the device has none, and a
line that cannot be written is skipped)
naming its source, the question mark or the decision model.
`tests/hooks/fixtures/pulse-ask-closings.ts` holds closing lines of both
kinds as data; `bun run scripts/pulse-ask-closings.ts` measures a real
model over them outside CI, sending each prepared and bounded in time as
the hook sends it, so its rate is the hook's.

The check runs only for a session with a person in it
(no subagent, no child session, no automated run with `CI` set), on a
machine on the brain store, with a working folder that gives a group and a
board snapshot that reads. It is an advisory heuristic: the question-mark
rule takes a rhetorical or quoted question outside code for an ask and
cannot tell that a token on a line belongs to its question, the model's
verdict is a probability and is wrong sometimes in both directions, and
neither guarantees anything about what the agent then does. Its cost is one more
model step, with the whole context, each time it fires, and the "Stop hook
says" line. A message with no question line costs a scan of its text, the
machine config and, where a decision model is enabled, one decision under
the hook's budget, which may fail over to the next configured provider with
the same prepared prose when the first cannot be reached and time remains;
with no question line and no decision model the board's snapshot is not read, nor when the payload lists background work; the board's snapshot is read only as a regular file under
a size cap, and the pointer files of the hook's own working folder and its
parents and the machine config's profiles are read only as bounded regular
files opened without waiting, so a FIFO there holds nothing. Switch it off with `pulse_ask_check_enabled: "false"` in the
machine config or `OPEN_SECOND_BRAIN_PULSE_ASK_CHECK_ENABLED=0`, also for
one-shot runs (`claude -p`, `codex exec`), which it cannot tell from a
person's session. `hooks/README.md` has the details.

### Language, session start and `brain_context`

The board has no language of its own (change pulse-writing-language).
Its fixed words are English, system words; every other text on it is what
an agent wrote, in the language the agent speaks with the user in its
session, or in another one the user asks for (by default that is the
user's language; nothing forbids another). One instruction says so,
fixed English text that names no language: "Write every text on the
board in the language you speak with the user, or one they ask for." It
is told once in each place the pulse rules are told: the core of the
server instructions, the description of `owner_language` of `brain_pulse`
(the tool's own description is held to 300 characters), the session start
block, the turn reminder, the brain-memory skill and the aider context
template. No answer of `brain_pulse` names a language, and no text is
refused for its language or its script.

`owner_language` on a write is optional and sets nothing: when it is a
tag, the agent's records of that write carry it, and the change command
reports it as the `language` of the changes the write makes
([brain-store.md](brain-store.md#the-sentence-key)). A value that is no
tag is accepted and tags nothing.

The setting `pulse.language` of earlier releases is retired: a value it
stored (set by hand or seeded from `owner_language`) is read and changes
nothing, `o2b brain settings` and `brain_settings` answer the name as no
setting, and a store that holds it behaves as one without it. An earlier
release on another machine of the same store keeps reading its own
`pulse.language` and naming it in its answers; the records this release
writes stay readable to it (an agent's raise carries `owner_language`
only as a tag, the shape it already accepts, and every other kind of
record carries it as a field it ignores).

Every fixed word of the page, the session start block, the prompt hook's
lines, the refusals, the fixed change sentences and the verb is English
(through 2.6.2 one other language had a table of its own); a change sentence an earlier
release stored as the product's own in another language is shown in
English. Record texts are shown as written, in any language and script,
and the board's limits count them in code points.

The session start hook adds the group's block to the session context,
charged before the topic heads and the pinned context: its counts, in
English (the open asks, the answered items, the open notices
and the stale items, which no notice is among: "2 open, 1 answered, 3
notices, 0 stale"), its open and answered items in the page's order, the
asks before the notices, the replies waiting, a footer that carries the
notice rule's duty and the ask rule's clause ("Each turn: merge, release,
verdict, failure, published task, changed decision, on the board with
`brain_pulse`. Asks too: no item, nothing asked; decide and go on."),
within 562 characters (470 for the rest of the block, as before); the line under the header is the one instruction
on the language of the board's texts ("Write every text on the board in
the language you speak with the user, or one they ask for."), naming no
language; and last, while a watch service
of this machine serves the board's web page and the line fits whole, the
page's address ("Web page: <address>", never with the access token;
[pulse-web.md](pulse-web.md)). A project whose board holds nothing open
or answered still gets the block, with the footer and no item line, so a
session of an empty project is given the duty too; with no group at all,
or off the store, there is no block. `brain_context` answers the same
block in `pulse` for hosts without hooks. The shared setting
`pulse.turn_reminder` (a boolean, `true`) takes the empty-board block and
the prompt hook's reminder line away when set to `false`; the footer's
wording is the same either way. The session start also starts the watch
service in the background where no unit of the installer runs it
([cli-reference.md](cli-reference.md#the-watch-service-and-the-web-page)).

### The page

On the machine that holds the view writer role, with a view folder
configured, the board is also a page of the human view: `pulse.md` at
the root of the view folder, its fixed words English. Its header line names
the time of the board's last change (its UTC day and
time to the minute, `2026-11-02 09:30 UTC`) and four counts:
what waits for the owner (open questions, approvals and actions), the news
(open notices), what blocks work (open and answered
items that are `blocked`) and what closed recently (closed items still on
the board): "2 waiting for the owner, 3 news, 1 blocking work, 4 closed
recently." While a watch service of that machine serves the board's web
page, one more header line names its address ("Web page: <address>", never
with the access token: the page is a synced file); it goes when the service
stops or its listener failed. Then every group in the board order above, "Outside projects"
last (one line while nothing is there). Inside a group each open item is
one line with its token, state, kind, `blocked` or `continuing`, the name
of the agent that raised it, since when, its deadline and the stale mark,
then the summary; the meanwhile line and the details follow under it,
the details in a quote (each line under `> `) as paragraphs and as the
lists their author wrote: a numbered item as its number and its text, a
bulleted item behind a dash, an empty quote line between two blocks. No device id and no machine name is shown: the agent
names tell the machines apart. An item's recent changes and their change
texts are never shown. The answered items come next, a notice the owner
answered among them. Then, in a project with open notices, a label line
with their count ("News: 3") and every open notice under it, the most
recently raised first: a notice's line holds its token, the kind word,
the agent and since when, and no state word, no waiting word, no deadline
and no stale mark. The page lists every open notice, since nothing on it
can be opened on request. Then the work
lines, then the three most recently closed items, each one line with its
token, `done` or `withdrawn` and the day, kind, summary and answer (no
waiting state, deadline or stale mark), and a count of the rest; a notice
the owner ended reads `seen` with the day in place of `done`, and a
notice a successor replaced reads `replaced by <the successor's token>`
instead. A successor's line is followed by a line naming the notices it
replaced (`Replaces: fx26, fx29`). Every text
an agent wrote is written as literal text, so a summary, a work line or
an answer never renders as an image, a link, HTML or a heading. The
details form the blocks and marks named under
["The details of an item"](#the-details-of-an-item) and nothing else: no
image, no HTML, no code block with a language a plugin could run, no link
but to an `https` or `http` address. It is written after every board change on that machine, when the
view folder exists, and by every render pass (`o2b view render`, the end
of a dream pass, the session start hook), which rewrites it when its bytes
differ, so a change from another machine shows after the next board call
or pass there. It starts with a
line saying it is generated and that edits are overwritten and never read,
and it is read-only after every render (the read-only attribute on
Windows). An edit is replaced at the next pass and never becomes a record;
a sync tool's conflict copy of it is left alone. A file at `pulse.md`
whose first line is not that generated line is a note of your own (the
view folder may be the vault root): it is never replaced, made writable
or removed, the page is not written while it is there, and a render pass
(`o2b view render` too) reports the page as refused, naming the note. A
file that starts with the generated line is the page, edited or not. With
the view folder at the vault root, the note tools refuse `pulse.md`
and its copies as they refuse the other view pages.

## Reading a part of a note

`brain_read_note` reads a note, or a part of it, from the page as it stands
now. It asks no index and writes nothing. The part is named in one of three
ways, and two of them together are refused:

- `line_start` and `line_count`. Without them the note is read from its
  first line.
- `path` as the pointer of a search hit, such as `Notes/plan.md:L120-L159`.
- `section`: the heading, with its level or without, or its path, such as
  `Plan > Decisions`. The section comes with its subsections. A heading in a
  code block or in a comment is no heading here.

Each line of `content` starts with its number in the file, front matter
included. `total_lines`, `lines_before` and `lines_after` say what stands
around the part, `pointer` names it again, and `checksum` names the state of
the whole page. One answer holds up to 20000 characters and ends between two
lines; when it ends early, `next_line` and `asked_end` say how to read on. A
line longer than that is given whole.

The paths are those the note tools may touch, and pages below `Brain/` can be
read as well, on a machine that switched to the brain store from the store and
not from the files it left behind. The daily log and the compiled pages, such as
`Brain/active.md`, are no pages of the store: there they answer
`target_missing`, and the resources `o2b://log/{date}` and
`o2b://preferences/active` give them. The write binding does not limit a read. The codes of a refusal
are `target_missing`, `target_unreadable`, `line_past_end` with
`total_lines`, `section_not_found`, and `section_ambiguous` with the paths
and lines of up to ten headings of that name.

A caller on another machine reads the page without its private parts, private
keys and credentials. Every line keeps its number, and an empty line or a
placeholder stands where something is held back. Numbers, headings and the
checksum are taken from that text, so where something is held back its checksum
differs from the one a caller on this machine gets for the same page. A page it
may not read answers like a page that is not there.

## Editing a part of a note

`brain_update_note`, and `update_note` in `brain_write_batch`, take `edit` in
place of `content`. It changes one place of the body and keeps every other
byte. `text` is the new text, and `mode` says where it goes:

- `replace_section` replaces the section `section` with its subsections.
  `text` starts with a heading line of the same level, as `brain_read_note`
  shows it. The blank lines at the end of the section stay. An empty `text`
  removes the section and needs `allow_empty`.
- `insert_before` and `insert_after` put `text` before the heading of
  `section`, or after the end of its last subsection.
- `prepend` puts `text` below the front matter.
- `replace_text` replaces the exact text `find` everywhere in the body, when it
  stands there `expected_count` times. Places are counted from left to right
  and do not overlap.

An insert adds a blank line above and below its text where none stands. A
section is named as in a read. An edit that leaves the note as it was writes
nothing and answers `updated: false`. A missing note is refused and not made.

The codes of a refusal are `section_not_found`, `section_ambiguous`,
`section_heading_missing`, `count_mismatch` with the `count` found,
`blank_overwrite_refused`, and `invalid_operation`, among others for a text
that opens a code block or a comment and does not close it, or that would hide
a heading outside the place.

A caller on another machine that is not shown the whole body gets
`private_parts_held` for every `edit` of that note, whatever it names. A whole
`content` of such a caller is refused as well when it holds the mark of a
hidden credential more often than the note does, or holds it at all while the
note has a credential the caller is not shown. Appending stays possible.

**Fields.** `null` in the `frontmatter` of an update removes that field. The
fields that say who may read or write the note (`owner`, `visibility`,
`access`, `confidentiality`, `sensitivity`, `locked`, `content_class` and
`origin_channel`) are not removed, and no tool sets `locked`. A text keeps
its type: `42` sent as a string is written as `"42"`, sent as a number as `42`;
the words `yes`, `no`, `on` and `off` are quoted, a date is not. A field that
holds nested values, a block text or a comment is not rewritten:
`target_frontmatter_lossy`.

**Lines.** What a write does not name stays byte for byte. One field is
excepted: a note stamped `origin_channel: cli` gets the channel of the tool
that changes it. A note whose line
ends are all CRLF gets the text of the caller with CRLF; one that mixes both
kinds gets it as sent. A note without front matter gets no empty block, unless
its text would be read as fields without one.

## Writing over the state that was read

`brain_read_note` and every creation, update and append of a note return a
`checksum`: 16 hexadecimal digits that name the state of the whole page.
`brain_update_note`, `brain_append_note` and those two operations of
`brain_write_batch` take it back as `expected_checksum`. The write is then
made only when the note is still at that state right before it is replaced.
Otherwise it is refused as `checksum_mismatch` with the current `checksum`,
and the note stays as it is; read it again before deciding what to write. A
write that would change nothing is refused for an old checksum too. A call
that names none works as before.

One checksum that does not match refuses a batch before its first write. A
note can change while a call runs: the answer is then `checksum_mismatch`,
`target_missing` or `PAGE_LOCKED`, by what became of it, or `target_changed`
when all that changed is a part the caller is not shown. A call that named no
checksum is told `target_changed` in each of these cases.

The checksum of a caller on another machine is taken from the text that caller
is shown. Where a part is held back it differs from the one a caller on this
machine gets, and other words in that part do not change it. The kept answer of a
repeated `request_id` holds no checksum.

Of two writers on one machine that name the same checksum, one is applied and
the other refused. What stays open is what the section below names as not
covered: a program that takes no lock, and a writer that was stopped for longer
than its lock lasts.

## Pages the owner locked

A note whose front matter holds `locked: true` is changed by its owner only,
in an editor. No tool, command or background pass writes it, moves it,
renames it or removes it; the refusal is `PAGE_LOCKED`. To allow a change, the
owner takes the line out. No tool sets or removes the mark. A note that cannot
be read is left alone too, since it may hold the mark; only a confirmed delete
of that note removes it.

- A batch with a locked note writes nothing, and `index` names the operation.
- A rename or a move of a folder that holds a locked note is refused, and
  nothing in it is moved. A caller on another machine is told only of notes it
  may read.
- A rename of another note goes on. A locked note that links to it keeps its
  link and is named in the answer. A pass over many notes leaves a locked one
  out, names it and goes on.
- A page that comes from a bundle or a pack arrives without the mark. Only a
  bundle of the owner's own vault, imported as trusted, brings it back.

The mark is read from the file, in any letter case and with or without
quotes. `locked: false` and a nested field of that name lock nothing. Pages
the product keeps below `Brain/` and pages of the human view are not covered,
and neither are an editor, a sync tool or a process of an older release.

## Two writers of one note

Sessions, tools and commands on one machine may write the same note outside
`Brain/` at the same time. No other write replaces one that is reported as
applied, because each writer compares the note with what it read and replaces
it under one lock of that note. A write that would lose another one is
refused instead, with nothing of it written. The note tools and batches
answer with a code, and other writers (labels, attributes, link repairs,
imports, reverts) say so in their message or name the note in their report:

- `target_changed`: the note changed after the call read it. The call is
  right to repeat; it then reads the note again.
- `note_busy`: another writer held the note longer than a write waits for
  it (five seconds, or `OPEN_SECOND_BRAIN_LOCK_WAIT_MS`). Try again. The
  lock of a writer that was killed is taken over once it is a minute old.
  When the clock of the machine was set back meanwhile, the lock is dated
  in the future, and the note stays refused until the clock has passed that
  date by a minute.

`brain_note_lifecycle` and `brain_tiers` with `restore` answer `note_busy`
for a held note as well, and `brain_tiers` answers `target_changed` for one
that changed meanwhile; a folder action names the note in `move_failures`
and moves the others. The answers do not say which process holds the note. A
state folder in which no lock can be made refuses the write by an error of
its own.

A batch looks at every note before its first write, and holds one note at a
time. A note that changes, turns busy or takes the name of a new one after
that stops the batch there:
`operations_written` says how many operations before it are written, and
`index` which one was refused. Repeat only the operations from `index` on.
An I/O error during a write has neither field: its message says from which
index to repeat, or to repeat none of them. When it says neither, no
operation was written, and the whole batch may be repeated. When a log line
was written and only its day page was not, the message counts it as written.
Once an operation is written, the whole batch sent again, also with the same
`request_id`, writes it a second time.

A note made under a name that was free is never written over another one that
took the name meanwhile: a graph import names it, a captured idea is added
to it, and a revert reports the drift. The one exception is a file system
without hard links (some network, FAT and exFAT volumes): there the writer
looks once more right before it puts the file in place, and a note made
between that look and the write is replaced.

What the lock does not cover:

- A delete waits for the lock, and does not compare the note with an earlier
  state. It can take an append with it that was applied right before.
- The lock holds for the processes that share one state folder. The locks
  lie there, never in the vault, so they do not reach another machine, a
  session with a state folder of its own, an editor or a process of an older
  release: such a program can still save over a note at the moment a tool
  replaces it, or the other way round.

## Write-time page lint (since v1.46.0)

The four note-write tools - `brain_create_note`, `brain_update_note`,
`brain_append_note` and `brain_write_batch` - can now return a top-level
`lint` key carrying ranked findings about exactly the pages that call
committed.

This closes a real hole rather than adding a nicety. Document validation
used to run only under `strict` on `brain_create_note`; update, append and
every batch operation committed with NO document validation at all and
returned a hardcoded success flag. Callers will therefore now see findings
on pages that used to be accepted in silence. The lint is not a new
policy: it runs the same error-severity validator a strict create runs,
plus the merged-link and broken-Brain-wikilink detectors the doctor
already reports, so a strict create and a linted update agree on what a
valid document is.

**The key is absent when there is nothing to say, and that absence means
clean.** A receipt for a clean write is byte-identical to the one that
shipped before. Because absence carries that meaning, a lint that could
not run reports itself rather than going quiet: the report then carries an
`unavailable` object (`code: "page-lint-unavailable"`, plus a message
composed from an errno code, never a path) with all counters at zero.

The report's shape:

- `findings` - ranked errors first, then by page, code and location, and
  capped at 25 entries. Each finding carries `severity` (`error` or
  `warning`), `code`, `page` (the vault-relative file), `path` (the
  location WITHIN the document: `body`, `frontmatter`, `tags`, or a link
  target), `message`, and `next_command` where the code has a registered
  exit.
- `total` / `returned` / `truncated` - findings detected, findings
  carried, and whether the cap dropped any. A capped list can never be
  read as a complete one.
- `skipped` - written pages that were not linted, each with a `page`, a
  `reason` from the closed set `page-over-byte-cap`, `page-unreadable`,
  `page-lint-failed`, and a `detail` carrying the measurement or the errno
  code. A page too large to validate, or one the lint threw on, lands here
  rather than vanishing - and one page's failure never discards the
  findings already collected for the others.

Since v1.64.0 the report can also carry a `near-duplicate` finding: the
authored body scores at least 0.8 Jaccard against an existing page in the
same directory and scope bucket. Exact duplicates were refused before;
close ones landed in silence. The score is computed over the body exactly
as authored, frontmatter is never compared or touched, an unreadable or
over-cap sibling is excluded as a candidate, and the finding never gates
the write - the receipt says what landed next to what.

Since v1.74.0 the lint answers at the caller's reach. A sibling the caller
may not read is never named, scored or counted on the receipt, and the
broken-wikilink and merged-link checks treat a withheld page as absent: a
wikilink to it reads as broken, and a merge chain ends at its first
withheld hop.

With the config key `near_duplicate_write_widening_enabled`
(`OPEN_SECOND_BRAIN_NEAR_DUPLICATE_WRITE_WIDENING_ENABLED`, default off)
set to `"true"`, the near-duplicate check also compares the written pages
with candidates from other directories, pulled from the keyword index
(the top 20 chunks per written page) and re-read from disk, under the
same 0.8 bar, scope bucket and reach. The pull spends no embedding call.
An index that cannot be opened, queried or closed, or any other failure
while collecting the candidates, does not fail the write and does not
disable the same-directory check: the report then carries
`widening: "index_unavailable"` and a `widening_detail` code naming the
failure, never a message or a path. With the key off nothing is opened
and the receipt is unchanged.

The lint runs AFTER the commit and reads what is on disk. It never gates
the write, and it never throws. A call that authored no bytes - a
`brain_create_note` with `if_exists: "skip"` that skipped, a log-only
batch - names no page and so carries no lint key.

Three write paths are deliberately outside this envelope, stated rather
than implied. `brain_write_session` keeps its own `errors[]` channel and
its own correction prompt: it validates BEFORE committing and refuses,
which is a different contract from an advisory computed after the fact,
and folding it in would give one tool two error channels. The write-session
engine and source distillation write through their own lexical validation
and bypass the note-write path entirely. Log appends (`brain_note`,
`brain_apply_evidence`) name no note path and are not linted, because the
log line is machine-composed rather than authored.

## Source distillation

`brain_distill_source` writes one idempotent distillation page per source
from atomic claims the calling agent supplies. The page is
`Brain/distillations/dist-<slug>-<hash>.md`: the hash names the source, and
the slug keeps letters of any script of the source path; a page an older
release wrote under the Latin-only slug with the same hash is rewritten in
place, never doubled. An ASCII source path keeps the stem it always had,
a Windows device name such as `CON` included (the stem is prefixed and
suffixed, so it is never a bare device name). The caller's reach is
asked of the page selected, under either slug, before it is read or
written: a page the caller may not read is neither read, rewritten nor
doubled beside, and the answer is the one an absent page gets (the new
slug's path, `created: true`, nothing written). `brain_ingest_source`
names its summary page `Brain/sources/src-<slug>-<hash>.md` by the same
rule and answers a withheld summary the same way. Open Second Brain runs no
model here: it validates the claims, checks every quotation inside them
against the source, and writes the page. The page cites each claim as
`[[source#^block]]` when the claim names a block.

Inputs:

| Argument | Type | Meaning |
| --- | --- | --- |
| `source_path` | string, required | the source identity: a vault-relative path or a URL |
| `claims` | array, required | `{ text, block? }` items; `block` is the source block id (`^abc` or `abc`); at most 1000 per call, and a claim's text is one line |
| `strict_quotes` | boolean, optional | since v1.67.0, refuse the whole write when any quoted span fails the check |
| `excerpt` | string, optional | since v1.67.0, the verbatim text the caller read from a `url-only` source, stored on the page |
| `agent` | string, optional | agent identity override |

Result keys: `distillation_path`, `created`, `claim_count`, `source_hash`
(absent when the source had no bytes to hash), `trust` (`trusted` or
`untrusted`), and since v1.67.0 `capture_scope` (always present) and
`quotes` (present only when at least one claim contains a quoted span).
`coverage` is present when the source is a file of the vault with marked
blocks (`^id`).

### What a distillation leaves out

`coverage` says how much of the marked source the claims cite: `blocks`, the
number of marked blocks, `cited`, `percent` (whole percent, rounded down, so
100 means all), `uncited`, the first 50 ids no claim cites in the order of the
source, `uncited_total`, their full number, and `unknown`, the ids a claim
cites and the source does not hold. A block that is marked twice counts once.
A source without marked blocks, an address and an excerpt have no `coverage`:
none is not zero percent. Nothing is written on the page, and an unknown id
does not refuse the distillation.

The figure and the quote check read the source as the caller is shown it. Below
local reach a block or a sentence in a `<private>` part is one that does not
exist.

### The quote check

Since v1.67.0, every quoted span in a claim is checked before the page is
written. A quoted span is the text between a pair of quotation marks in a
claim. A quotation mark is any character with the Unicode
`Quotation_Mark` property, so straight, curly, low-high, guillemet and
corner-bracket quotes all count without a list of languages. Marks pair
by position: an opener follows the start of the text, whitespace or
punctuation other than a mark that just closed, a closer is followed by
the end, whitespace or punctuation. A mark whose Unicode category is
opening or closing punctuation (low-9 marks, corner brackets) is
directional by itself, so corner brackets pair even when glued to
ideographs. Any other mark with a letter on both sides (an apostrophe
inside a word) is never a delimiter. A closer pairs only with an opener
of its own width (single with single, double with double), so a
possessive apostrophe never ends a double quote. Only the outermost
closed span is checked; a quote inside it is part of its text. A mark
that finds no partner is counted as `unpaired` and left on the page
untouched, and it hides no later quote. A mark separated from its text by
an ordinary space is counted as unpaired, not checked; a single no-break
or thin space, as in spaced guillemets, is allowed. A pair holding fewer
than two letters or digits (`rock 'n' roll`) is not a quote and counts
as two unpaired marks. An empty span is not a quote.

Each span is compared with the evidence after the same normalisation is
applied to both sides: Unicode NFC, inline Markdown reduced to its
display text (paired emphasis and code markers, so `snake_case` and
`2*3` stay as written, `[text](url)`, `[[target|alias]]`,
`[[target]]`), line-leading block markers (on the evidence side only: a
span's own leading `3. `, `- ` or `> ` is wording) and a trailing ` ^id`
removed, quotation-mark variants folded, whitespace runs collapsed. Case,
punctuation and wording are never folded. The normalised span must then
be an exact substring of the normalised evidence that starts and ends on
a word boundary, by the Unicode word rules, so `"safe"` does not verify
inside `unsafe`. A span holding an ellipsis (`…` or three or more dots)
is split there, and every fragment must appear in order without overlap;
an edge next to an ellipsis may fall inside a word. A bracketed insertion such as
`[sic]` is not interpreted and fails as a mismatch. The page bytes are
never normalised; normalisation is used for the comparison only.

The evidence depends on the claim:

- A claim with `block` is compared with that block only. A block id that
  resolves nowhere gives `block-not-found`, an id defined twice gives
  `block-ambiguous`; neither falls back to the whole source, because the
  citation is part of what the page asserts.
- A claim without `block` is compared with the whole source and verifies
  as `verified-in-source`, a weaker outcome than `verified-in-block`.
- A source whose bytes are not valid UTF-8 gives `source-not-text` for
  every span. A source with no local bytes gives `url-only`.
- A vault source the caller may not read at its transport reach (or, with
  `integrity.owner_scope_delivery: fail`, another owner's page) is treated
  exactly as an absent source: every span gives `url-only`, no
  `source_hash` is returned or recorded on the page, the page lands in the
  untrusted lane with `capture_scope: url-only`, and an `excerpt` is
  accepted for it.

The bytes checked are the bytes read once for `source_hash`, so the
verdict and the digest on the page always describe the same content.

**A failed span is unquoted by default.** Its two quotation marks are
removed, the words stay, the write lands, and the result names the
failure. The page never shows an unverified quote. Unquoting changes the
bytes the caller supplied; this is deliberate, the change is reported in
`quotes.findings`, and an identical re-run produces an identical page.

**Strict refusal.** With `strict_quotes: true` the whole write is refused
when any span would be unquoted, and nothing is written. The refusal is a
JSON-RPC error with `INVALID_PARAMS` and `error.data.code` set to
`quote_unverified`; its message names claim indices and outcomes
(`claim 0: not-in-block`), never claim text or paths. Unpaired marks
never trigger a refusal.

The `quotes` report:

| Key | Meaning |
| --- | --- |
| `checked` | quoted spans examined |
| `verified_in_block` | spans found verbatim in the cited block |
| `verified_in_source` | spans found verbatim in the whole source (claims without `block`) |
| `unquoted` | spans that failed and lost their quotation marks |
| `unpaired` | quotation marks without a partner, counted only |
| `findings` | one `{ claim, outcome, span }` per unquoted span: `claim` is the 0-based claim index, `outcome` one of `not-in-block`, `not-in-source`, `block-not-found`, `block-ambiguous`, `source-not-text`, `url-only`, `span` the span text capped at 120 characters |
| `total`, `returned`, `truncated` | the findings list is capped at 25 and declares its own truncation |

A page whose claims held spans carries `quotes_verified` and
`quotes_unquoted` in its frontmatter. A page without spans is
byte-identical to the one earlier releases wrote.

### Capture scope and the excerpt

Since v1.67.0, `capture_scope` says how much of the source the vault
actually holds:

| Value | Meaning |
| --- | --- |
| `full-local` | the source is a file this vault holds |
| `bounded-local` | the source has no local bytes, and the page stores a verbatim excerpt the caller read |
| `url-only` | the source is a URL, or a vault-shaped path with no file behind it |

The page records `capture_scope` in its frontmatter only when the value is
not `full-local`, so a page over a local source stays byte-identical.
`excerpt` makes `bounded-local` reachable: for a `url-only` source the
caller passes the text it read, at most 65,536 bytes of UTF-8. The page
stores it under a `## Excerpt` heading in a fenced block with the info
string `excerpt`, records its sha256 as `excerpt_hash`, and quotes are
checked against it. An excerpt is refused with `INVALID_PARAMS`, before
anything is written, when the source is a file the vault holds (the file
is the evidence), when it holds no text (only whitespace, control or
format characters), when it contains NUL, or when it exceeds the cap.

## Source ingest

`brain_ingest_source` keeps one summary page per source under
`Brain/sources/`. A file of the vault is one source however its path is
written: `Articles/a.md`, `./Articles/a.md`, `Articles/../Articles/a.md` and
`[[Articles/a.md]]` lead to the same summary and the same distillation. A page
an earlier release wrote for `./Articles/a.md` is updated in place. Two
addresses that differ in a slash or in the part after `#` stay two sources. A
file at the top of the vault counts as a file of the vault only when it is a
note (`.md`): `notes.txt` alone could be an address, so it keeps the spelling it
is given with. So does a file below a top folder with a dot in its name
(`v1.2/a.md`), which could be a host.
`brain_search_by_source` and `brain_delete_by_source` compare paths in the same
way, so any spelling of the path finds what was written under another one.
`brain_delete_by_source` also names what it leaves: `kept_archive_entries` holds
the archived texts that stay, `unresolved_originals` the sources in a folder of
the vault that lead to no file, each with the reason. Below local reach
`kept_archive_entries` is never given, also when a text stays: the page that
cites it can be one the caller is not shown. A text no page cites any more, left
because a part of the brain could not be read or lies out of the caller's reach,
is found by no later forget, so forget a source whose archived text must go at
local reach. In a
brain store a rule the owner wrote or ended stays and is listed under
`mentions`.

Text that only has to be found needs no ingest: `brain_create_note` stores it,
and a Markdown file of the vault that its scope takes in is in the search index
anyway. A file of another format is not.

A `brain_write_session` that submits or approves a page with
`kind: brain-source` for a source that has another page of this kind is
refused with `source-has-page`, and the refusal names that page: cite the
source from a page of another kind, or open the session on the page that
exists. The record of the session keeps the refusal without the name of the
page. A page marked private that the caller may not read is not mentioned and
refuses nothing; where the store keeps one in its private part, the call is
refused with the fixed answer that every write gets there, which names no page.
Two pages of one source from an earlier release stay as they are;
`brain_hygiene` reports them together.

### How much of a source was read

`lines_read` is the number of lines of the file the agent read before it wrote
the summary. The length is measured from the file: its line feeds, plus one
for a last line without one; below local reach it is the text without its
`<private>` parts, as the caller got it. A smaller number, or 0 for a file with
a line, is refused with `source_read_short` before anything is stored, so the
next `brain_ingest_batch_plan` still offers a file that is new or has changed
since its last ingest. An accepted number stands in the answer and on the page
as `source_lines_read`; the page leaves it out when it counts the lines of a
`<private>` part. It is `null` in the answer when the file changed before
the page was made; after a later change the count stands for the counted bytes
alone. The next plan offers the file again either way. Without the argument an
ingest behaves as before, and the page says nothing about it. It is a guard
against forgetting: a caller that sends a false number is believed.

### When a source was written

`event_time` is the date of the source itself: a day as `YYYY-MM-DD`, or a full
ISO 8601 time with `Z` or an offset, read as UTC without one. The page keeps it
as `authored_at` and `valid_from`, a time in UTC, and `created_at` stays the time
of the ingest. A search hit shows it when it lies after 1970-01-01, and a search
with `since` and `until` judges the page by it. A value of another form, a day that does not exist and a date in the future
are refused before anything is stored; a day counts as future until it has begun
in some time zone. So is a date that is not before a `valid_until` of the page
that is still ahead; one that has passed is dropped by the ingest, which brings
the page back. A later ingest without the argument keeps the date, one with another
date replaces it.

### When a source changes afterwards

The summary page of a file in the vault carries the sha256 of the file as
`source_content_hash`, as a distillation does, unless the file is private or
holds a `<private>` part. The page of an HTML, CSV or TSV file carries the
digest its section was derived from, as before. The `freshness` detector of `brain_hygiene`, part of
the default scan, compares it with the file: a changed source is reported with
the page, the source and both digests, a source that is gone as missing. One
more finding of the level `info` counts the summaries without a digest, which
the next ingest of the source adds, and the pages it could not check. The scan
changes nothing, and one scan reads at most 256 MiB of sources. Below local
reach a file that is or may be private in part is read without counting towards
that number. The scan then names no digest and says nothing about a source that is private or
missing.

## Safety notes

- The vault path is bound to the server instance at startup. Tools cannot
  escape it.
- `second_brain_status` reuses the same redaction logic as `o2b export-config`.
- Brain writers (`brain_feedback`, `brain_apply_evidence`, `brain_note`,
  `brain_pinned_context`)
  go through atomic-rename writes so an interrupted call leaves either
  the prior or the new file, never a torn hybrid.
- MCP tools can declare lightweight output contracts; declared contracts are
  validated against `structuredContent` before the text mirror is emitted.
- Since v1.32.0 the `vault_path` fields returned by the core tools carry a
  stable opaque store reference (`vault://<hash>`) instead of the absolute
  host path, because tool responses land in model context. Set
  `expose_host_paths: true` (or `OPEN_SECOND_BRAIN_EXPOSE_HOST_PATHS=true`)
  to restore the raw path. Until v1.49.0 only three sites honoured that
  rule and every other `vault_path` returned the raw host path; the field
  now comes from one function (`src/core/runtime/vault-path-field.ts`) at every
  emitting site, and `tests/core/architecture/vault-path-census.test.ts`
  enumerates those sites from the source so a new one cannot opt out. On
  a device config that cannot be read the field carries
  `{ "error": "..." }` naming the file, rather than falling back to the
  path it exists to redact.
- Since v1.32.0 `brain_feedback` responses include a conflict advisory when
  the incoming principle closely resembles a confirmed same-scope preference
  (the write still proceeds); the advisory names the preference id and the
  similarity evidence.
- Since v1.33.0 four belief-lifecycle tools join the surface (102 total):
  `brain_lifecycle` (tombstone / supersede / temporal-replace / tip /
  curator), `brain_claims` (claim-graph queries: current truth,
  truth-at-instant, replaced-by, contested-by), `brain_decision`
  (record / outcome / rate / list / compare / similar / history / recall;
  `record` needs only `title` and `chosen`: `assumption` and
  `review_date` are optional, and a review obligation is opened only when
  a review date is given,
  plus the open-decision actions open / list_open / show_open / resolve /
  discard that park a question with enumerated options at
  `Brain/decisions/open-<slug>.md` and later mint the real decision page
  through `resolve`),
  and `brain_tension` (detect / list / show / confirm / dismiss / resolve).
  Decision-change receipts store only accountable provenance; free-text
  hidden-reasoning fields are rejected by the closed schema.
- Since v1.33.0 `brain_session_grep` accepts `since` / `before` turn-time
  bounds and `brain_search` results carry `authoredAt` when the indexed
  document preserved a turn instant. Context-pack reports list unresolved
  tension warnings for injected subject notes.
- Since v1.34.0 `brain_status` joins the surface (103 total): one
  consolidated operator snapshot over doctor, semantic health, hygiene,
  stale scan, review queue, active profile, and state-file health, with a
  next-command hint on every problem line.
- Since v1.34.0 existing tools gain optional params: `brain_ingest_batch_plan`
  accepts `src_subpath`, `exclude`, and `reconcile` (dispatched-vs-ingested
  gap report), `brain_ingest_source` accepts `pre_extract` (deterministic
  code-structure seeds), `brain_doctor` accepts `repair` / `apply` (guarded
  fixes for doctor-detected classes), and `brain_search` accepts `degree`
  (backlink/outlink cardinality predicates). Omitting every new param keeps
  each tool's output byte-identical.
- Since v1.35.0 three note-write tools join the surface (106 total):
  `brain_update_note` (update an existing note's body and/or merge
  frontmatter keys), `brain_append_note` (append to an existing note's
  body), and `brain_write_batch` (an ordered mixed batch of create note,
  update body or frontmatter, append note, apply evidence, and append log
  line operations, validated and projected in memory first and committed
  all-or-nothing; the first invalid operation aborts with a typed error
  naming its index and nothing touches disk). All three enforce the exact
  create-note safety envelope: path traversal, the Brain machinery root,
  and vault-scope-excluded paths are refused, and a missing target is a
  typed error.
- Since v1.35.0 `brain_session_grep` accepts `include_raw` (carry the
  original raw capture inline beside each derived record, every item
  stamped with an `extracted` boolean discriminator) and
  `raw_budget_chars` (clip raw payloads while identity fields survive).
  Search outcomes carry the `memory_trust_assessment` and
  `retrieval_decision_trace` receipts when the retrieval trust gate is
  enabled. Omitting the new params keeps each tool byte-identical.
- Since v1.36.0 `brain_diarize` joins the surface (107 total): a
  read-only entity profile with a deterministically computed
  stated-vs-evidenced section (each line carrying an evidence identity)
  and one needs-llm-step envelope for the prose; unknown entities are a
  typed error.
- Since v1.36.0 `brain_deep_synthesis` structured content additively
  exposes per-finding `causal_context`, decomposed `confidence`
  components (support, opposition, freshness, coverage), and the
  `excluded_findings` ledger with `excluded_finding_count`; prior fields
  are unchanged.
- Since v1.37.0 `brain_retrieval_plan` joins the surface (108 total): a
  shadow-only per-question retrieval advisor composing query
  intent/weights, the summary-surface route, impact-per-token
  allocation, the calibrated token-impact ledger, and observed route p95
  latency into a read-only plan with a marginal-value stop; it exposes
  no mutating parameters and changes no ranking.
- Since v1.37.0 `brain_search` accepts optional `session_scope` and
  `project_scope` filters (composite scope keys; omitting them keeps
  results byte-identical) and its outcome carries an advisory `surface`
  field when the deterministic router selects the summary surface;
  non-summary queries are unchanged.
- Since v1.38.0 `brain_health` additively carries a
  `suppressed: { concept_gaps, batch_inflation, baseline }` object when
  the optional `health.silence_before` watermark hides at least one
  advisory finding whose underlying entries are entirely older than the
  baseline date; the verdict is computed from the surfaced findings, the
  key is absent whenever nothing is hidden, and with no watermark set
  the output is byte-identical to v1.37.0.
- Since v1.39.0 eleven content-returning tools accept an optional
  `agent_scope` argument (`brain_context_pack`, `brain_pre_compress_pack`,
  `brain_anticipatory_context`, `brain_brief`, `brain_retrieval_plan`,
  `brain_file_context`, `brain_search_expand`, `brain_deep_synthesis`,
  `brain_search_by_source`, `brain_agent_query`, `second_brain_query`),
  joining `brain_search` and `brain_query` which already had one. A page
  that is ownerless matches every scope; an owner-tagged page matches
  only its owner; a page whose ownership cannot be read is withheld. The
  preference-backed surfaces additionally require
  `integrity.owner_scope_delivery` to be `warn` or `fail`; the
  search-backed ones filter whenever a scope is passed. Five `brain_brief`
  views that cannot honour a scope (`daily`, `weekly`, `monthly`,
  `operator`, `today`) reject an explicit `agent_scope` with
  `INVALID_PARAMS` naming the view rather than accepting and ignoring it.
  The tool count is unchanged at 108 and no output schema changed.
- Since v1.49.0 the no-argument surfaces that reach owner-taggable artifacts
  apply the ownership rule using the server-resolved agent identity, and only
  under `integrity.owner_scope_delivery: fail`. They are `brain_backlinks`,
  `brain_unlinked_mentions`, `brain_moc_audit`, `brain_hygiene` (both `scan`
  and `apply`), `brain_scaffold_stub`, `brain_doctor` (including `repair`),
  `brain_claims`, `brain_idea_discovery`, `brain_stale_scan`,
  `brain_event_trace`, `brain_agent_diff`, `brain_analytics` (every view that
  names an artifact: `timeline`, `concept_synthesis`, `belief_evolution`,
  `dedup`), `brain_health`, `brain_retention`, `brain_review_candidates`,
  `brain_clusters`, `brain_trigger` and `brain_dream` - plus the `preference`,
  `topic`, `backlinks` and `log` MCP RESOURCE templates, which had no
  ownership filtering at all and returned another owner's file verbatim. A
  withheld row is dropped and no count reports it, so a filtered report reads
  exactly like a report over a vault that never held the rows; a withheld
  resource answers with the same not-found message an absent one produces.
  `brain_hygiene apply` and `brain_doctor repair` bound the PLAN, so the write
  is bounded and not only the payload. With the gate `off` or `warn` all of
  them are byte-identical - `warn` observes nothing here by construction,
  because reporting what `fail` would withhold is itself the disclosure. `brain_backlinks` additionally gains an `unparsed` key,
  present only when the walk skipped an artifact it could not parse: a `count`
  of 0 beside a non-empty `unparsed` is not a measurement, which is the
  distinction a legacy-frontmatter vault previously could not make.
- Since v1.39.0 `brain_context_receipts` accepts a third `summary`
  operation, plus `since`, `until`, and `max_receipts`. The summary folds
  existing receipt records for one session into counts, distinct items,
  and per-item injection frequency and token cost. Receipt emission is
  opt-in, so a window with no receipts returns `recorded: false` carrying
  no counters at all - a consumer must branch before it can read a
  number, so "nobody enabled receipts" can never be read as "retrieval
  injected nothing". An uncomparable `since`/`until` value is rejected
  with `INVALID_PARAMS` rather than filtered into an empty result.
- Since v1.39.0 `brain_doctor` additively carries an `uncertain` array
  for conditions the doctor attempted but cannot claim completed
  cleanly - dropped frontmatter lines, lineage-ledger findings, stale
  lock files, and a missing vault identity marker. The key is absent
  when there is nothing to report. `brain_hygiene` likewise gains an
  additive top-level `link_integrity` key, which reports
  `measured: false` with a reason rather than a misleading zero when the
  index's last run was not a forced full pass.
- Since v1.39.0 `brain_anticipatory_context` reports a `cache_refusal`
  reason when a cached pack is refused because the vault state it was
  built from has moved or its validity window has expired, instead of
  silently serving or silently rebuilding.
- Since v1.40.0 `brain_doctor` additively carries `next_command` on each
  reported issue whose code has a registered exit, and a `no_exit` object
  giving, once per code, the reason a class has no single command. The
  two are complementary: a caller can tell a class it can act on from one
  that needs a human judgement over content, and neither is silent. Both
  keys are absent when every reported code has an exit, so the payload is
  byte-identical for a vault whose findings all resolve.
- Since v1.40.0 `vault_health` notices carry the same `next_command`
  field, resolved from the same registry, so the notice channel no longer
  requires a consumer to match the command out of an English sentence.
- Since v1.40.0 `brain_dream` accepts `step` and `gates`. `step` runs one
  independently-runnable step; any other value, including the five phase
  labels, is refused with the coupling named rather than silently running
  more than was asked. `gates` overrides a dream gate for that run only
  and never writes to `_brain.yaml`. `step` is deliberately not a schema
  enum, because an enum would swallow the per-step refusal reason, which
  is the deliverable for the steps that cannot run alone.
- Since v1.40.0 `brain_skill_proposals` accepts a `recover` operation and
  four contract arguments on `accept` (`prerequisites`, `rollback`,
  `side_effects`, `verification`), plus an `evidence` operation that
  reports a proposal's self-declared support beside the independently
  recorded procedural outcomes. Three states stay distinct: recorded
  successes, recorded failures, and no recorded outcome at all - the last
  is never reported as a zero success rate. `recover` is the operator
  surface for an accept sequence a crash left outstanding.
- Since v1.40.0 `brain_procedural_memory` entries carry the four contract
  fields back on `list`, so a contract written at acceptance is readable
  rather than write-only.
- Since v1.40.0 `brain_session_summary` accepts an optional
  `project_scope`, normalized by the same slug rule as the session axis.
  A digest written without one keeps its existing dedupe key byte for
  byte. At local reach a `write` that names none takes the project of the
  folder the server was started in, as a checkpoint does, and that project
  is part of its dedupe key: the same content stored earlier without a
  project is then a digest of its own.
- Since v1.40.0 `brain_analytics` accepts `view: dedup`, folding the new
  `ingest_dedup` continuity records into a trend. The counts are exact-hash
  drops only; the semantic layers nominate candidates and never drop, so
  nothing in this view may be read as a semantic discard.
- Since v1.41.0 `brain_ingest_batch_plan` scopes `src_subpath` by the
  repository's own declarations, so a scoped plan answers the same about a
  tree as an unscoped one. Beyond the existing typed error for a value
  escaping the source root, two refusals are reachable. A `src_subpath` that
  crosses a submodule or nested checkout is refused with an error naming
  the boundary directory: those files belong to that repository, no `exclude`
  pattern can re-open a boundary, and the error says to plan against that
  repository directly. A `src_subpath` that starts below a directory the
  repository ignores is not walked: the plan returns no batches and carries
  an `ignore_warnings` entry whose `source` is `--src-subpath`, naming the
  ignored directory and the `exclude` `!` re-include that opens it.
- Since v1.41.0 a batch plan carries `ignore_warnings` whenever the walk
  could not apply something as declared: a malformed pattern in one of the
  repository's own ignore files, an ignore file that exists but could not be
  read, or the `--src-subpath` case above. Each entry carries `source`,
  `line`, `pattern`, and `reason`; `line` is 0 for a warning that concerns no
  single pattern line. The key is absent when there is nothing to report, so
  a tree that declares no ignore files serializes exactly as before. None of
  these warnings fails the plan - the repository is an input, not operator
  intent - while a malformed operator `exclude` pattern still fails the call,
  naming the pattern and the reason it would not compile.
- Since v1.43.0 the four caller-named write tools -- `brain_create_note`,
  `brain_update_note`, `brain_append_note`, and the note operations of
  `brain_write_batch` -- name the write binding among their refusals. All
  four share one envelope, so all four raise it; the tool descriptions
  previously enumerated a refusal list it was missing from, which a caller
  reads as complete. The binding is declared in
  `write_binding.path_prefixes` in `Brain/_brain.yaml`; absent block, no
  binding, and every write path is byte-identical to before the key
  existed.
- Since v1.43.0 a refused write reports BOTH spellings of its reason, so an
  agent can act on the one it received. `data.code` is the surface code
  (`write_binding`, `invalid_path`, `excluded`, `exists`, `config_invalid`,
  ...): snake_case, the same enumeration every other refusal on the write
  surface uses, and what a client branches on. `data.diagnostic_code` is the
  advisory registry spelling of the same state (`write_binding` ->
  `write-binding-refused`, `config_invalid` -> `config-invalid`), and
  `data.next_command` is the command that registry code resolves to (`o2b
  vault inspect <relpath>` and `o2b brain doctor` respectively). A surface
  code with no registered advisory code carries neither key rather than a
  null.
- Since v1.43.0 a vault whose `Brain/_brain.yaml` exists and does not
  validate refuses caller-named writes with `data.code: "config_invalid"`
  naming the config by its VAULT-RELATIVE path (`Brain/_brain.yaml`) and
  carrying `next_command`, instead of a bare fault carrying an absolute
  host filesystem path. It stays a JSON-RPC INTERNAL_ERROR rather than
  INVALID_PARAMS on purpose: no argument the caller could send would
  succeed, and the operator holds the fix.
- Since v1.43.0 a `frontmatter` key must be a key this format can read
  back -- a letter or underscore followed by letters, digits, `_` or `-`.
  The emitter escaped values but wrote keys raw, so a key containing a
  newline emitted extra frontmatter lines; combined with `brain_update_note`
  merging caller keys over existing ones and a last-wins reader, that let a
  caller overwrite a key it never named. `template_variables` keys are
  unaffected: they are not frontmatter keys and never become a line of a
  file.
- Since v1.46.0 `brain_intake_entities` requires bytes behind the source it
  cites. An extraction whose `source` names no file this vault holds is
  committed to the quarantine lane, where it used to land its entities
  active. The tool's response reports the lane it actually committed in as
  `trust` (`trusted` or `untrusted`), so a caller told only which ids it
  created is no longer left to guess whether it can read them back.
  Quarantine is one-way, which is why the shape gate that decides "could
  this identity be ours at all" errs toward the operator's own notes: an
  identity is trusted only when it is shaped like a location inside this
  vault AND that location holds a readable file. An unreadable file is not
  a verdict - only "nothing is there" answers the trust question, and a
  permission denial or an I/O failure is refused with the vault-relative
  identity and the errno code rather than quarantining the operator's own
  note over a `chmod`. **What this does not buy, stated plainly:** a caller
  forced to name a real file can still name an unrelated one. This removes
  a free bypass - a plausible-looking string no longer suffices - and makes
  the claim auditable afterwards through the SHA-256 of the cited bytes
  recorded beside a trusted intake. It does not make the claim true, and
  nothing on this side of the boundary can: there is no unforgeable caller
  identity in the MCP surface.
- Since v1.46.0 `brain_search` carries a `retrieval_trail` key on any answer
  that narrowed or came back empty: `retrieved` (rows handed back, which
  `total` does not state), `pool`, a `degraded` array over a closed
  vocabulary of stable identifiers, and an `empty` corpus statement on a
  zero-result answer no degradation accounts for. Every `degraded[].detail`
  carries identifiers and integers only, never a provider message, a
  filesystem path, or the query text. The `index-stale` entry's detail
  carries `behindCount` when the index-behind census was measured for this
  answer - cached for at most 60 seconds and invalidated by this process's
  own note writes, so a write from another process can leave the count up
  to a minute old - the documents the next incremental run would add,
  update or delete, counted under the same staleness gate that fires the
  code; a measured zero rides too, and absent means not measured, never a
  zero. The response schema declares the code
  enum, so a build emitting a code outside the vocabulary fails its own
  contract rather than handing a client a value it cannot interpret. The
  key is absent - never null - on a healthy answer, so an existing
  consumer's bytes are unchanged. The vocabulary and the matching CLI
  surface are in [`cli-reference.md`](cli-reference.md).
- Since v1.46.0 every `recall_telemetry` record carries a `channel` naming
  the seam it came through (`mcp`, `cli`, `hook`). It is stamped by the emit
  site and is not a tool argument, so no caller can claim a channel it did
  not use. `brain_recall_telemetry` `list` and `summary` accept it as a
  read filter and `summary` returns a `by_channel` rollup; an unrecognised
  value is `INVALID_PARAMS` naming the accepted set. Records predating the
  field carry no channel and fall into no bucket - see
  [`observability.md`](observability.md).
- Since v1.51.0 `brain_extract_signals` joins the surface (111 total): the
  batch counterpart to the regex fact extractor. Called with a `session`
  alone it is read-only and returns that session's imported USER turns plus
  exactly one needs-llm-step envelope; called with `items` it validates the
  mined signals - structurally, then against a per-session cap and a
  per-item confidence floor - and writes the accepted ones into
  `Brain/inbox/` as `source_type: auto_extract` signals, subject to the
  durability denylist and to `Brain/pending/` staging when write approval is
  on. `auto_extract` is a new member of the closed `source_type` vocabulary,
  distinct from `extracted` (regex) forever, because their trust profiles
  differ; a reader from an older build refuses a file carrying it rather
  than misreading it. A payload over the cap or below the floor is refused
  whole, naming the limit and the offending value - nothing partial lands.
- Since v1.51.0 `brain_skill_proposals` accepts two further operations and
  no new tool. `page_candidates` is read-only: it gates the vault's user
  pages on the page-meta trio (`tier: core`, a non-stale lifecycle,
  `_confidence: high`) and an observed-reuse floor, skips any page an
  installed skill already covers, and returns one needs-llm-step envelope
  per admitted page plus every skipped page with the reason and the
  measured value behind it. `page_draft` validates the returned SKILL.md
  draft - structurally, then against the rule that its `name` is a legal
  skill directory name - and STAGES it as a pending proposal under the new
  `mature_page` pattern kind, inside the vault. Nothing reaches the skills
  root until `accept`, which materializes a `SKILL.md` there through the
  same write-ahead journal the procedure branch uses; the journal records
  the absolute path it is about to write, so a rollback removes exactly
  that file (and the directory it created for it, only while empty).
  Sticky rejection applies as it does to every other pattern kind.
- Since v1.51.0 `brain_design_note` joins the surface (112 total): the
  one-shot sibling of the panel lane. Called with a `topic` alone it is
  read-only - it grounds the topic in the vault's tension records, decision
  records and truth projections using the same deterministic token overlap
  `brain_decision`'s similar-decision lookup ranks with, and returns one
  needs-llm-step envelope. A store this vault holds NOTHING in is named in
  `empty_stores`; a store that holds records and matched none of them is
  not, because those are different facts and lead to different next moves.
  An empty vault is a grounded report, never a refusal. Called with a
  `note` it validates the written note - structurally, then against the
  rule that EXACTLY ONE alternative sets `recommended: true` - and commits
  it as `Brain/decisions/design-<date>-<topic>.md`, beside the panel
  outputs. Zero and two-plus recommendations are both refused and the
  refusal states the count found; a note for the same topic on the same day
  is refused rather than overwriting the first, including one an older
  release wrote under the Latin-only slug (a different topic that once
  shared that slug does not hold the name). A panel of the same topic and
  day under the old slug likewise holds its target.
- `brain_rules` says whom each confirmed rule is about, the person, a
  project or the environment, which decides the human view's page:
  `about-me.md` shows only the rules about the person. `unclassified`
  lists the rules with no subject yet (by `cursor`, at most 100 a page),
  `classify` sets `about` (a person rule with its `facet`, a project rule
  with its `project`) on up to 100 existing rules as the caller's
  classification, and `check` holds back the person rules that name a
  project the store knows. Nothing is deleted or retired. An agent's
  person classification is checked as `brain_feedback`'s `about: person`
  is: refused when it names a known project or holds machine text, and
  counted as a strike against the server's own identity (a token's
  agent, or the agent the server resolved), never against a name the call
  states; from `rules.strike_limit` strikes in 30 days it needs the
  owner's own sentence in `raw` (a few words restating the rule, not the
  rule copied; where the host names the calling session's log, words of
  an owner's turn, else the call is asked to restate it). `raw` is never
  checked for projects or machine text. A rule whose words the owner
  wrote is never checked, held back or counted. At a reach that withholds
  the private partition, `unclassified`, `classify` and `check` read the
  shared partition only, so no answer or refusal names a private rule or
  project. The owner's own classification (`o2b brain rules classify`)
  always wins and is never checked.
  `brain_feedback` takes `about`, `facet` and `project` the same way, and
  answers with `about` (`unclassified` when none was given). `batch` hands
  out one batch of at most 20 rules that the content repair
  `rules-without-subject` could not file by shape, with the answers it
  takes (`person`, `project`, `environment`, `uncertain`); `classify` with
  that `batch` id answers it: every rule of the batch once, `uncertain`
  allowed. The whole batch is checked before anything is written: ids that
  do not match the batch, answers that collapse to one label, or a
  `person` answer for words that name a known project or hold machine text
  reject it, and after two rejected batches no batch is handed out for a
  day. An accepted batch is closed once its subjects are written, so a
  write that fails leaves it to be answered again. It is written with the
  agent's authority and the
  repair's provenance, so the owner's `o2b brain repair undo` takes it
  back; an `uncertain` rule is not offered again for a week. A batch
  carries `projects`, the project names the store knows (at a reach that
  withholds the private partition, those `shared` holds), and a `project`
  answer that spells one of them in another case, with other separators
  or with its words run together is filed under the store's spelling. The
  tool hands out the next batch
  whenever the last one is answered or rejected; the session start points
  to one batch at a pause in the user's work. When nothing is left to
  offer, the answer is `status: none` with `uncertain` (rules that rest as
  uncertain until their week ends) and `by_shape` (rules the repair files
  by shape at its next pass, never offered).
  A subject, its hold and a strike are written where the rule is shown:
  to `shared` for a rule the shared partition holds, however much private
  history it has, so the pages and a machine without `private` read it,
  and to `private` for a rule only `private` holds. A project subject
  whose project's name only private records hold (a private topic, any
  subject in `private`, the rule's own private words), in whatever case,
  width, accents or separators (a name of one letter and symbols, or of
  symbols only, as it is written), stays in `private`, and a hold's or a
  strike's reason written to `shared` names no such project.
- Since v1.52.0 the three needs-llm-step lanes whose artifact is a wikilinked note -
  `brain_diarize`, `brain_design_note`, and the dream pass's rollup rungs -
  additively carry `link_candidates` on their envelope: the note basenames a
  `[[wikilink]]` in the answer can actually resolve to, with the `total` the
  vault holds and a `truncated` flag when the bound could not carry them
  all. It is built from the basename walker alone - no embedding, no vector
  store, no index - and a truncated manifest says so in its own schema hint
  rather than reading as the whole vault. The envelope spine is unchanged
  and the three lanes that produce no wikilinked note (`brain_extract_signals`,
  `brain_skill_proposals` page drafts, `brain_write_session`) carry nothing new.
- Since v1.52.0 `brain_extract_signals` is the one lane that commits SEVERAL artifacts from
  one validated payload - a file per mined item - so its result additively
  carries `reconciliation` (`attempted` / `found` / `missing`, the missing
  keys named, in the wave's shared vocabulary; a deduped or gate-rejected
  item is a named refusal, not an attempted write). A commit that fails part
  way still refuses with the same accounting AND the first real error, never
  a partial success, and now also leaves a durable record of the partial
  write under `<vault>/.open-second-brain/dead-letters/` - the new
  `write_dead_letters` state surface - so a caller that drops the response is
  not the only record that it happened. Nothing in this tool removes a dead
  letter; `o2b state status` names the location and the records are listable
  from core. Single-artifact lanes are deliberately excluded: their one
  failure IS the response. No new tool - the surface is unchanged.
- Since v1.53.0 `brain_context_pack` reads its `query` two ways. The default is
  the substring filter it has always been - a case/Unicode-insensitive match
  against `topic + principle`, every miss dropped with a `filter-miss` skip -
  and an omitted `query_mode` keeps that reading byte-identical. `query_mode:
  "ranked"` instead ORDERS the curated candidates by structural token overlap
  (the same deterministic, stopword-free kernel the rated-decision matcher
  uses - no model, no embedding, so it works on an install that has never
  indexed a vector) and excludes none of them, so a natural-language turn
  prioritises the budget rather than emptying the pack. `query_mode` requires
  `query`; the schema states the pairing as `dependentRequired` and the
  handler refuses a mode with nothing to read. Everything the lane exists for
  - the containment guard, the curated preference pool, the tombstone and
  supersession-tip filters, owner-scope delivery, `max_tokens`, the named skip
  reasons, and the server-issued `receipt_id` - applies unchanged in both
  modes. The tool also stops discarding the report's `warnings`: injection-time
  tension warnings and the owner-scope observation now reach the caller as
  `brain_pre_compress_pack` has always passed them, absent when empty. No new
  tool - the surface is unchanged.
- Since v1.84.0 `brain_context_pack` accepts `packing_policy`, a strictly
  opt-in claim order over the two candidate populations that already share
  the one `max_tokens` budget: the preference-derived pages (the facts
  lane, the distilled layer) and the retired pages (the pages lane).
  `facts_first` claims for the facts lane first; `retired_first` hands the
  first claim to the pages lane and lets the facts lane fill the exact
  remainder. Inside a lane the shipped comparator order holds: tier first,
  then recency, with query relevance joining the comparator only in the
  `ranked` and `semantic` modes - the pages lane is query-ordered only
  there, never in the default substring mode, where the query filtered
  rather than ranked. The total never grows, claiming is strictly sequential with
  no minimum-page floor, the per-memory character cap stays lane-internal,
  and the synthesized attention block stays a reserved charge neither lane
  draws. `packing_policy` requires `query` (the schema states the pairing
  as `dependentRequired` and the handler refuses a policy with nothing to
  order, exactly like a mode with nothing to read); a policy against a
  vault where one lane holds no candidate is refused by name with
  INVALID_PARAMS naming the lane and the member, never a silent no-op. The
  response gains a `packing` object - the policy name and each lane's
  allocation, delivered spend, candidate count and item count - only when
  the caller named a policy; an omitted `packing_policy` runs the unified
  comparator pack byte-identical, adds no member, and writes no receipts
  or telemetry keys. The receipt and telemetry budget metadata and the
  prompt-prefix metric segment carry the policy under the same rule, as a
  closed-vocabulary member of the frozen tuple. No new tool - the surface
  is unchanged.
- Since v1.54.0 a page may RESERVE itself against remote reads, and the
  reservation is enforced rather than advisory. A vault page whose
  `visibility:` frontmatter carries the reserved token is not returned, not
  counted, and not named in an error when the request arrived at `remote`
  reach. The other visibility tokens are unchanged: they remain opaque,
  caller-scoped view filters, and the caller's own `visibility` argument
  still narrows exactly as before - what it can no longer do is name the
  reserved token and be handed the page. A vault that never wrote the token
  sees no change.
- Since v1.54.0 the reach a request arrived at is MINTED by the transport
  and refused when a caller supplies it. stdio mints `local`, because the
  caller started this process and holds whatever filesystem access it runs
  with. An HTTP bind mints from the bind host alone: loopback is `local`,
  every other interface is `remote`. The value is set after the caller's
  runtime options are spread, so a runtime option cannot claim a reach the
  bind did not establish, and a `Host` header is never read for it. A
  `tools/call` carrying a reach-shaped argument is refused with `-32602`,
  the refusal token `caller-supplied-reach`, and structured `data`
  (`tool`, `refused_arguments`, `reserved_argument_names`). The check runs
  ahead of the unknown-argument gate and does not consult the tool's
  schema, so an open schema is covered too; argument names are compared
  case-folded and separator-free, so `reach`, `transport_reach` and
  `transport-reach` are one argument rather than three. `disclosure` is
  deliberately not reserved - it is the unrelated result-depth mode on the
  recall surfaces.
- A write attempted while a store migration of this vault, its rollback or
  the removal of its legacy tree holds this machine's migration gate is
  refused the same way, by every tool (a Brain log note included, and also
  when the tool reported the refusal as an error of its own): `-32602`, the
  refusal token `migration_in_progress`, and structured `data`: `code`,
  `tool`, `run_kind` (`migration`, `rollback` or `removal`), `run_id`,
  `since`, `holder` (`running`; `unknown` when its process is alive but
  whether it is the run's own process cannot be told, the message then
  naming `o2b brain migrate-store --force-release-gate`; or `stopped` when
  the run's process is gone or its pid now belongs to another process),
  `gate_fault` (`damaged` or `unreadable` when the gate file is no
  readable gate, the message naming the file and what clears it, else
  null), `progress` (how far the run is, the step status shows, recorded
  from the moment the run holds the gate; null only for a run of an older
  release), `retry` (`later`: call
  again once the run has finished; `recover`: the run stopped and nothing
  lifts the gate until it is continued by the next start or by
  `next_command`) and `next_command` (for a stopped run
  `o2b brain migrate-store --resume`, `--rollback` or `--remove-legacy`;
  `--force-release-gate` for a damaged gate; null while the holder's
  process is alive, `running` or `unknown`, where the remedy is to wait,
  and for an unreadable gate). A readable gate gates only the vault it
  names: other vaults and other machines are not gated. A gate file that
  is damaged or cannot be read names no vault, so it refuses writes to
  every vault on this machine until it is cleared (`gate_fault` says
  which, the message names the file and the remedy); nothing is appended to the Brain log for this refusal. A
  result over its preview budget comes back cut with `artifact_id: null`
  while the gate is held, since the artifact store lives in the vault.
- Since v1.55.0 a write attempted while the vault is FROZEN
  (`o2b brain freeze`, marker `Brain/.state/frozen.json`) is refused with
  `-32602`, the refusal token `vault_frozen`, and structured `data`:
  `code`, `tool`, `frozen_at`, `by`, `reason`, and
  `next_command: "o2b brain unfreeze"`. The refusal is raised by the vault
  write guard, so it covers every tool that puts bytes in the vault -
  including the internal writers a tool composes - rather than a list of
  write tools somebody maintained. A tool whose records live only in the
  brain store (topics, the task board, the pulse board, the subjects of
  rules) makes the same check before its first record.
  Each refused call also appends one
  `write-refused` event to the Brain log naming the tool, the caller and
  the marker's reason; when that append itself fails, the payload carries
  an `audit_reason` saying why rather than reporting a record that does
  not exist. No MCP tool sets or clears the freeze: lifting one is an
  operator decision about a fleet an agent cannot see, so `freeze` and
  `unfreeze` are CLI-only. `brain_status` reports the state as
  `frozen: null | { frozen_at, by, device_id, reason }`.
- Since v1.54.0 a withheld page is reported exactly as an absent one. On
  the key-addressed reads - a chunk id, a preference id, the templated
  `o2b://` readers - the message is byte-identical to the one an absent
  subject produces, because both key spaces are enumerable and a
  distinguishable refusal would be an existence oracle over exactly the
  population the boundary hides. What the `local` bypass proves is
  filesystem-equivalent access, or a request that originated on this host.
  It does NOT prove operator intent: a remote host can spawn a stdio
  subprocess. The alternative - no bypass at all - would take an operator's
  own reserved notes away from the operator's own shell.
- Since v1.55.0 every note write is attributable. `brain_create_note`,
  `brain_update_note`, `brain_append_note` and the note operations of
  `brain_write_batch` each append exactly ONE `note-write` log event carrying
  a write id, the operation, the target path, the content hash and byte size on
  both sides, and the agent the server's own config names; the bytes an update
  or append replaced are kept content-addressed under
  `Brain/.state/write-images/<sha256>` so a recorded write can be undone from
  what it displaced. The bytes land BEFORE the event is appended, which is the
  ordering that keeps a log failure from failing a write - and the receipts say
  so rather than staying silent: every note-write receipt carries `write_id`,
  and `write_id: null` arrives with an `audit_reason` naming what went wrong. A
  skipped create (`if_exists: "skip"`) authored no bytes, so it carries no
  `write_id` at all. `brain_writes` reads the record back. One new tool - the
  surface grows by one.
- With the optional decision-model turn pre-filter (`extract_prefilter`, see
  [`decision-models/extract-prefilter.md`](decision-models/extract-prefilter.md)),
  the `brain_extract_signals` plan may additively carry `turns_dropped` (turn
  ids left out of the envelope; `turns_mined` then lists the kept turns),
  `skipped: { reason: "decision_model_prefilter", turns_dropped }` with
  `llm_step: null` when every turn scored below the threshold (nothing to
  mine, distinct from the no-user-turns refusal), and
  `decision_model: { degraded }` when a request failed and every turn was
  sent. With the use `off` none of these fields appears. Commit items accept
  an optional string `source_turn` naming the plan turn a rule came from.
- Since v1.86.0 `brain_extract_signals` remembers barren mines. A commit
  that ends with nothing written and nothing staged records a zero-yield
  tombstone in the session mining ledger beside the session import ledger,
  keyed on a SHA-256 of the mined turn material; the next plan over that
  session at unchanged content runs before the pre-filter and spends
  nothing, returning `skipped: { reason: "mining_tombstone", mining_outcome:
  { written, staged, deduped, durability_rejected } }` with `llm_step: null`
  and empty `turns_mined` - the recorded breakdown is the evidence, never a
  bare empty plan. A re-import that changes the session's turns changes the
  hash and re-opens it with no clearing step. The `force` tool argument
  bypasses the tombstone for exactly one plan call, for a caller that
  removed the downstream preference and wants the session re-proposed; a
  corrupt mining ledger refuses the plan by name rather than reading as
  empty. The commit keys its record on the session's turns as they stand
  at commit time. A plan that hands out an envelope records the hash of
  the turns it offered as a pending survey, so answering the envelope with
  `{session, items}` (an empty `items` included) is all it takes: the
  barren commit writes its tombstone only while the session still holds
  exactly the surveyed turns, and a turn imported after the plan, two
  pending plans over different turns, or no plan since the last commit
  withholds it and names why in `mining_ledger_failure` (a yield is
  recorded either way). A plan whose survey could not be recorded carries
  `survey_record_failure`. The optional `surveyed_turns_hash` argument
  passes the plan's hash back as a check - a value that is not a SHA-256
  hex digest (the empty string included) refuses the commit, and one the
  session no longer matches writes no mining record and names why. A
  commit that succeeds but cannot record its tombstone still succeeds and
  carries `mining_ledger_failure` by name.
- Advisory decision-model fields (optional, see
  [decision-models/dedup-tension.md](decision-models/dedup-tension.md) and
  [decision-models/labels.md](decision-models/labels.md)). All of them are
  absent, and every output is byte-identical, while the use is off. With the
  `dedup` use in enforce, `brain_hygiene scan` dedup findings and
  `brain_doctor` `entity-alias-candidate` warnings gain
  `decision_model: { verdict, probabilities, model, calibrated }`
  (`same | related | different`); a confident `different` is listed last with
  `decision_model_low_priority: true`, never hidden. `brain_tension` gains the
  read-only `verify` action (`slug` optional; without it every unresolved
  tension) returning `available`, `mode` or `reason`, and the rows with the
  same field (`contradicts | compatible | unrelated`; a confident `compatible`
  or `unrelated` is listed last). `brain_labels` gains the read-only `suggest`
  operation (`path`, optional `dimensions`) returning per dimension
  `{ dimension, suggestion, probabilities, confidence, current, model,
  calibrated }`, `suggestion: null` in shadow, for `none` and below the
  confidence threshold; `{ available: false, reason: "decision_model_off" }`
  while the use is off, and a private note is refused. None of these writes to
  the vault, and `suggest` never assigns.
- Since v1.62.0 the ingest plan accounts for what it sets aside. Every
  `skipped_non_extractable` entry carries a `reason` from a closed, typed
  set and a `detail` naming the value behind it (the legacy free-text
  sentence still parses as input); `skipped` stays a list of path strings
  for unchanged files. The plan adds `skip_reason_counts` per reason, and extensionless regular files nothing
  can classify are counted in an `unclassifiable` object (`total`,
  `by_extension`); both keys are absent while empty, so a plan with nothing
  set aside serializes exactly as before. Note receipts gain an optional
  `path_advisory` when authored content mentions an absolute host path -
  absent when the content is clean, and never present for log-line
  operations; the advisory never blocks the write. `brain_doctor` reports
  `orphan-session-ref` warnings whose `fix` field names
  `o2b brain orphan-repair`, and an embeddings-health verdict
  (`embeddings-backlog`, `embeddings-census-unrecorded`,
  `embeddings-health-unmeasured`) that is fail-soft: an unrecorded census
  lands in `uncertain`, never in healthy. For a caller on this machine,
  `embedding-text-withheld` counts there the pages whose text is not sent
  to an embedding provider on another machine; it asks for nothing.
- Since v1.63.0 `brain_write_batch` accepts an optional string `request_id`
  (at most 256 characters after trimming) that makes a retried batch apply
  once. With it, the result gains `request_id` and `receipt`:
  - `applied`: this call committed the batch and recorded the ID.
  - `duplicate`: the same ID with the same operations was already recorded.
    Every other field is the retained result of the call that committed;
    nothing is written, re-validated or linted.
  - `concurrent_duplicate`: this call committed, but a concurrent call
    recorded the same ID and payload in between. Both writes landed and the
    fields are this call's own.
  - `payload_conflict`: this call committed, but a concurrent call recorded
    the same ID for a different payload in between. The writes landed and
    this call's receipt is not recorded; a `receipt_note` says so and that
    the batch must never be resent under a new `request_id`.

  The same ID with different operations, found before any write, is refused
  with `INVALID_PARAMS` and the idempotency ledger's mismatch message; a
  blank ID, one over the cap or a non-string value is refused with
  `INVALID_PARAMS` before any write. The receipt is recorded in the
  idempotency ledger after the commit, with its log paths vault-relative
  (a duplicate rebuilds them under the vault serving the retry), under its
  own `write_batch` key space, so a request ID never collides with a
  `brain_feedback` or `brain_apply_evidence` `idempotency_key` of the same
  text. The one exception is a peer still running v1.62.0, which ignores the
  key space: there a feedback key equal to a synced batch request ID is
  refused with the named idempotency mismatch error, never silently
  deduplicated, until that peer is upgraded. Without `request_id` none of
  these keys appears and the payload is unchanged.
- Since v1.63.0 `brain_search` accepts `match_mode`: `all` (the default)
  requires every term, `any` matches a document carrying any one term.
  Caller-typed `AND` / `OR` / `NOT` / `NEAR` tokens are dropped in both
  modes, and an `any` search is cached apart from an `all` one. `match_mode`
  (`all` | `any`) and `disclosure` (`full` | `cards`) are literal enums; any
  other value is refused with `INVALID_PARAMS` naming the accepted values.
  The `brain_search` description now ends with a when-to-search cue: when a
  query misses, consult `brain_recall_gate` before widening recall.
- Since v1.63.0 `brain_ingest_source` with `pre_extract` adds `uses` edges
  from `.tsx` / `.jsx` sources to the components their opening tags name,
  and an `imports` seed whose relative specifier (`./` or `../` in
  TypeScript and JavaScript, leading-dot in Python) names exactly one
  ingested file carries `resolved_to`, that file's vault-relative path. A
  specifier that climbs above the vault root, or matches no file or several,
  binds nothing; `to` always keeps the raw specifier.
- Since v1.63.0 the `brain_doctor` `sync-conflict-log` finding also sweeps
  the audit week directories (`Brain/log/session-lifecycle/`, `hygiene/`,
  `secret-custody/`, `watchdog/`, `schema-mutations/`), the hook-audit and
  watchdog-audit directories under `.open-second-brain/`,
  `Brain/skill-proposals/`, `Brain/preferences/` and each repository
  directory under `Brain/projects/git/`; a directory it cannot list lands in
  `uncertain`. In the directories that also hold whole files, a conflict copy
  that is not a `.jsonl` shard (a proposal file, a preference note, a git
  `state.json`) keeps the same code with the whole-file remedy: compare it
  with the original, keep the right version by hand, then delete the copy.
  The maintenance journal's `.open-second-brain/` root is not swept.
- Since v1.64.0 `brain_maintenance` (`run`) takes `force_cost`, which
  bypasses a positive embedding cost gate for this run's reindex and is
  recorded on the spend receipt when it did. The reindex task stays
  keyword-only unless config `maintenance_embeddings` is `true` (env
  `OPEN_SECOND_BRAIN_MAINTENANCE_EMBEDDINGS`); with it, the task requests
  the embedding phase whenever the resolved semantic config can reach a
  provider, and the spend preview is computed inside the task, so a run a
  gate skips carries no `spend` block. The result gains an additive `spend` block - the `banner`
  estimate announced before the pass, and the `receipt` (model, tokens,
  `estimated_usd`, `forced`) the completed pass priced, also carried on its
  task row and journaled on the `maintenance_spend` metrics surface. A run
  killed mid-spend receipts nothing; a pass killed at its safeguard
  deadline is a `timed_out` row. `brain_hygiene`'s `detectors` enum
  widens to `slug-collisions` (default-on; same-stem allocation residue in
  one directory) and `tags` (opt-in; inline body tags only - malformed,
  inconsistent and orphan findings, never frontmatter tags arrays), and the
  default is the sweep of every registered detector except the opt-in ones.
  The `lint` key on note-write receipts can carry `near-duplicate`
  findings: an authored body at 0.8 Jaccard or above against an existing
  page in the same directory and scope bucket, advisory like every lint
  finding. `brain_doctor` reports `merge-chain-dangling` warnings for a
  `merged_into:` pointer whose canonical resolves to no file - reporting
  only, with the repair named as the content judgement it is.
- Since v1.89.0 `brain_maintenance` (`run`) also dispatches the lane's fifth built-in task, `relink`, which recomputes the entity anchors of the page-sourced signals already stored with the shipped matchers and the page-link resolver. The task previews by contract: it reports per source page what it would add - the result carries that report as an additive `relink` block whenever the task ran, on the CLI JSON payload and here alike - and it rewrites the stored `entities:` lines only when the call passes `relink_apply` (`--relink-apply` on the CLI), which routes the run through the same write guard every lane write answers to. A dry run writes nothing, including the skip-audit log the shared anchorable build stamps on the apply arm; a signal without a Raw section is counted by neither arm.
- Since v1.65.0 `brain_maintenance` (`run`) also runs the custom lane tasks
  an install declares in its machine config (`maintenance_custom_<name>`,
  behind the default-off `maintenance_custom_tasks` switch), after the four
  built-ins and under the same gates; they appear as `custom:<name>` task
  rows. `retry_tasks` accepts `custom:<name>` for a declared task, refuses
  an undeclared one by name with the registered list, and refuses a list
  longer than the tasks this install registered; the schema `maxItems` is
  the built-ins plus the custom-task cap of 8. A refused declaration comes
  back in `custom_task_errors` while the valid tasks still run. No argument
  can add, edit or read a command: commands live only in the machine
  config, never in the vault. Once the switch is on, a caller with
  `force: true` and `retry_tasks` can run the declared commands whenever
  it calls, past the window and busy gates; leave the switch off on a
  server whose callers should not. A task runs from the home directory
  unless it declares a `_cwd`, without the variables whose names declare
  a credential, and its background processes are killed with its process
  group at its timeout or when the server exits. A duplicated
  `retry_tasks` entry counts once, and the `status` notice names the env
  override when that turned the tasks off.
- Since v1.67.0 `brain_distill_source` checks quoted spans in claims
  against the cited block or the source, unquotes a span that fails and
  reports it under `quotes`, refuses the write with `quote_unverified`
  under `strict_quotes: true`, accepts a bounded `excerpt` for a
  `url-only` source, and always returns `capture_scope` (see "Source
  distillation"). `brain_ingest_source` returns `capture_scope`;
  `brain_intake_entities` and `brain_ingest_source` treat a cited vault
  file the caller cannot read at its reach as an absent source (untrusted
  lane, no `source_content_hash`, `url-only`);
  `brain_research_report` returns `capture_scopes`, one per entry of
  `sources` in the same order, and stamps a `capture_scopes` frontmatter
  list when any source is not `full-local`; a source written without an
  extension is matched against its `.md` note, and a source backed by a
  vault file the caller cannot read at its reach is reported `url-only`,
  the same answer as an absent file; a cited file the filesystem refuses
  to stat never aborts the report and reads `url-only`; a title holding a
  line break is refused. `brain_hygiene` gains the
  default-on `capture-scope` detector: a retrievable page of active
  knowledge whose every cited source is currently `url-only` gets a
  `warning` finding with `proposed_action: review`. The scope is
  re-derived from each source identity at scan time, so a page whose
  local source was deleted reports as `url-only`, and a `bounded-local`
  page counts as backed only while its excerpt still matches
  `excerpt_hash`. Quarantined pages (those carrying the untrusted
  marker) are skipped; the marker already names the condition. A cited
  file the caller cannot read at its reach counts as `url-only` for that
  caller, in the scan and in the `brain_status` hygiene count. Below
  local reach the scan's `link_integrity` reports `measured: false` with
  reason `reach`, because its counts are taken over the whole index.
  `brain_ingest_batch_plan` plans a file the caller cannot read at its
  reach as an absent one (visibility is a rule over Markdown pages, so the
  plan's `unclassifiable` counts of other files are the same at every
  reach), and `brain_ingest_source` records a source in
  the content manifest only in the trusted lane.
- Since v1.68.0 more readers treat a record the caller cannot read at its
  reach as absent. `brain_context`, the `o2b://preferences/active`
  resource and `brain_pre_compress_pack` hand a remote caller the active
  digest without such a preference or retired record: its line, its
  count and its most-applied entry go, and the pack's top-K walk skips
  it. A remote caller always gets that render, stamped with the file's
  `generated_at`, or with the time of the call when its token may only
  read; a local caller with no owner scope still gets the
  file's own bytes. `brain_brief` `view="digest"`, the
  `o2b://digest/latest` resource and the `o2b://lessons` resource do the
  same for the activity and lessons digests: such a record, its rows,
  its counts, the log events naming it and their share of the agent
  summary go, and a remote digest neither takes a report snapshot nor
  shows its delta. `brain_brief` `view="morning"` leaves such a
  preference out of its list, and below local reach it shows no pending
  trigger and marks none delivered. The resource also follows the owner gate now, as
  `brain_context` does, so under `integrity.owner_scope_delivery: fail`
  it answers with the caller's own view. `brain_health` drops a finding
  any of whose members the caller cannot read, and `brain_doctor` with
  `repair` derives its plan only from findings the caller can read: such
  a record is neither planned, counted under `unfixable`, nor written by
  `apply`. The generic page readers (`brain_search` and every other
  tool that reads a page by path) no longer return the compiled digest
  pages `Brain/active.md` and `Brain/lessons.md` to a remote caller,
  because those pages compile records that may be reserved; a remote
  client reads the active digest through the three readers above and the
  lessons digest through `o2b://lessons`.
  `brain_ingest_source` with `pre_extract` reads Terraform
  (`.tf`, `.tfvars`) and redacts credentials in import specifiers
  (see `o2b brain pre-extract` in
  [`cli-reference.md`](cli-reference.md)).
- Since v1.69.0 ingest reads more than Markdown. One format registry
  maps a file's extension to a format: Markdown and the lightweight
  markups (`.md`, `.markdown`, `.txt`, `.text`, `.rst`, `.org`) are read
  as they are, CSV, TSV and HTML (`.csv`, `.tsv`, `.html`, `.htm`) are
  extracted, and PDF, the Office formats (`docx`, `xlsx`, `pptx`, `odt`,
  `ods`, `odp`), EPUB, RTF and images are named but not extracted.
  `brain_ingest_batch_plan` plans CSV, TSV and HTML files by default, and
  a planned file whose format is not text carries `format` beside
  `status`. A file of a named format that is not extracted is listed in
  `skipped_non_extractable` with reason `format-not-extractable` and the
  format as `detail` (before the schema skips, and counted in
  `skip_reason_counts`) instead of adding to `unclassifiable`; an
  `extensions` override that lists its extension still plans it.
  `brain_ingest_source` derives a section from an HTML, CSV or TSV file
  in the vault, by format and with no new argument, in the trusted lane
  and only from a file the caller can read at its reach. The page gains
  `source_format` and `source_content_hash`, and the derived section
  comes after `## Connections to existing notes`. For HTML, `## Parts`
  holds one fenced block with one line per heading, `h<level> <trail> |
  lines <a>-<b>` (the trail joins the ancestor headings with ` > `, the
  line span is 1-based in the extracted text), never body text: at most
  256 parts, each heading capped at 200 characters; the result gains
  `parts` (`{extracted: true, count, omitted?}` or `{extracted: false,
  reason}`). For CSV and TSV, `## Table` holds fenced plain-text row
  groups under `### Rows <a>-<b>`. The first record is always the header,
  and every group repeats it, so each search chunk of the page carries
  it, except the later pieces of a single row longer than a group's
  token budget, which can still be split across chunks; a group holds at
  most 50 rows and 600 tokens. A `.csv` file is read as
  semicolon-delimited when its first record has at least two fields on
  semicolons and more than on commas. Cells are joined by ` | `; inside
  a cell a backslash, `|`, a backtick, a line feed, a carriage return
  and a tab are written as `\\`, `\|`, ``\` ``, `\n`, `\r` and `\t`, and
  every other control character (C0, DEL and C1) as `\u{XXXX}` with its
  code point in four uppercase hexadecimal digits, so no cell can end the fence or reach a
  terminal raw. The caps are 1,000 rows, 64 columns, 256 characters per
  cell and 256 KiB per section, and each cut is named in
  `table_truncated`; only the first 4,096 code units of a cell are read
  for redaction, and a longer cell counts as cut. A `<private>` region
  is hidden before the records are split, so a region spanning records
  hides every row between its tags. Each HTML heading is redacted
  (`key=value` credentials and URL userinfo) before it is capped, only
  its first 4,096 code units are read for that (a longer heading ends in
  `…`), and in the parts list a backslash in a heading is written as
  `\\` and a `|` as `\|`. The page gains
  `table_delimiter`, `table_columns`, `table_rows`,
  `table_rows_rendered` and `table_truncated` (absent when nothing was
  cut); the result gains `table` (`{rendered: true, format, delimiter,
  columns, rows, rows_rendered, truncated?, redacted_cells}` or
  `{rendered: false, format, reason, detail?}`, with reasons
  `source-not-local`, `not-utf8`, `contains-nul`, `malformed-quoting`
  and `empty`). Every value in a column whose header names a credential
  is replaced, and every other cell goes through the output redactor
  with URL credentials included; `redacted_cells` counts both. A
  credential no pass recognises stays on the indexed page and in its
  embeddings, as it already sits in the file in the vault. A summary page
  that carries a derived section is at most as visible as its source: it
  takes on the source's own `visibility` tokens; when the page already
  had a `visibility`, it gets the audience both the operator and the
  source allow; when they share none, the page is withheld below local
  reach. A leading frontmatter block in an
  HTML, CSV or TSV source is not extracted, so it is never read as table
  data or text. A URL source, an absent file and a file the caller
  cannot read at its reach all answer `source-not-local`, with no digest and no section. A Markdown or
  text source has no `parts` and no `table` key and its page is
  unchanged. An operator-set `visibility` on a summary page is now kept
  when its source is ingested again. `brain_recall_gate` accepts an
  optional `turn_id` (a string of at most 512 characters), recorded on
  the `gate_telemetry` record, and refuses a `turn_id` or `session_id`
  over 512 characters or a `telemetry_host` over 200 with
  `INVALID_PARAMS` before it runs, with telemetry on or off. The recall
  verdict's root coverage and the ids of the daily and weekly
  `brain_brief` views answer at the caller's reach: below local reach a
  root counts as reached only through a page the caller can read, and
  the daily and weekly views leave out the status transitions,
  retirements and contradictions that name a record the caller cannot
  read (under its `pref-` or its `ret-` id), withhold a source pointer
  when every evidence event citing it is about such a record, or when
  the pointer names a page the caller cannot read, recompute the
  `events_by_kind` and `vault_delta` counts from the events the caller
  may see, and take no report snapshot and show no `delta`. Since
  v1.70.0 the today, monthly and operator views answer at the caller's
  reach too; only the operator view's `dream_summary` counts, and the
  dream warnings its trust verdict folds in, still count over the whole
  Brain layer, and they name no record. The read-only preview of the same
  extraction is the CLI verb `o2b brain extract` (see
  [`cli-reference.md`](cli-reference.md)).
- Since v1.69.0 more readers treat a page or record the caller cannot
  read at its reach as absent; a local caller and the CLI see no change.
  Below local reach the daily log pages (`Brain/log/`, the JSONL
  sidecars included) are not served by the generic page readers
  (`brain_search` and every other tool that reads a page by path).
  `brain_analytics` `view="timeline"`, `view="belief_evolution"` and
  `view="concept_synthesis"`, `brain_brief` `view="today"`,
  `view="digest"` and `brain_event_trace`, `brain_claims` (current and
  history), `brain_backlinks` and `o2b://backlinks/{id}`,
  `o2b://log/{date}`, `o2b://topic/{topic}`, `o2b://preference/{id}`,
  `brain_query` with any selector, `brain_moc_audit`
  and every `brain_doctor` finding answer at the caller's reach: a record
  is judged under each id it answers to (`pref-` and `ret-`), a log
  entry naming such a record is dropped before any limit or total, and a
  dream shared with a readable record is kept with its readable
  transitions only. `o2b://log/{date}` re-renders the day from the kept
  entries. A refused preference or hub answers as an absent one, and a
  refused MOC member is neither listed nor sized. The `brain_doctor`
  findings `orphan-evidence` and `malformed-evidence-range` now carry
  `sources` (the preference the evidence is about) and
  `removed-tool-reference` carries `path` (vault-relative on the wire),
  so each names its record structurally; the messages are unchanged.
  `brain_search_by_source` and `brain_delete_by_source` honour the reach
  of a derived summary page: such a page, and the content-manifest entry
  of a source the caller cannot read, are left out of the answer and
  left in place. A `brain_ingest_source` below local reach leaves a
  summary page the caller cannot read untouched and answers as a first
  ingest would. An entity intake of a source that is reserved against
  remote reads records no `source_content_hash`. A byte-order mark
  before a frontmatter block no longer hides that block, so its
  `visibility` applies to the page. The empty-search coverage verdict no
  longer counts a root as reached through a page the caller cannot read.
  Some counts still run over the whole Brain layer and name no record:
  the operator view's `dream_summary` counts (and the dream warnings its
  trust verdict folds in) and the status views; the ranking statistics of `brain_search` are taken over
  the shared index.
- Since v1.70.0 `brain_context` renders the operator's scoped rules for a
  local caller. After the standing-rules block, and before the memory
  body, `content` carries a `## Scoped operator rules` block built from
  `Brain/standing-rules/project/<key>.md`,
  `Brain/standing-rules/harness/<harness id>.md` and
  `Brain/standing-rules/host/<device id>.md`, the files whose key matches
  the scope the server resolved: the project from the nearest
  `.o2b-vault.json` pointer above the directory the server was started
  in, the harness from `--harness` (falling back to `--host-target`) and
  the host from the device id. The result then carries an optional
  `scoped_rules` key, present only when at least one file matched or the
  block carries the notice that host-scoped rules were not applied:

  ```json
  {
    "scope": { "project": "proj-x", "harness": "claude-code", "host": null },
    "files": [
      { "path": "Brain/standing-rules/project/proj-x.md", "axis": "project", "truncated": false }
    ]
  }
  ```

  `path` is vault-relative, `axis` is `project`, `harness` or `host`, and
  `truncated` is `true` for a file the `active.scoped_rules_max_chars` cap
  cut; `brain_context` has no injection budget, so the cap applies as
  configured. The tool renders the notice that host-scoped rules were
  not applied, with `scope.host: null`, when the device id cannot be
  resolved but the call can still be answered, for example when no
  device id is stored yet and the configuration directory cannot be
  written; an unreadable configuration file, or a config home that
  cannot be created, fails the whole call first. No argument of the tool
  names this scope. Below local reach neither the
  block nor the key appears: the output is the same as for a vault
  without the directory. Every write tool refuses a path inside
  `Brain/standing-rules/`, as it refuses `Brain/standing-rules.md`. See
  "Scoped operator rules" in [`how-it-works.md`](how-it-works.md).
- Since v1.70.0 more brief and doctor counts answer at the caller's
  reach; a local caller and the CLI see no change. Below local reach
  `brain_brief` `view="today"` lists no open loop or obligation from a
  page the caller cannot read and counts only the files it may read in
  `scannedFiles`; `view="monthly"` counts events, status transitions,
  retirements, contradictions and neglected areas from the events the
  caller may see, the same rule as the daily and weekly views;
  `view="operator"` takes its doctor counts from the findings the caller
  may see, its digest counts from readable pages, its top actions from
  readable targets before the top entries are picked, its verification
  entries and their counts from the records and pages the caller may
  read, and recomputes its trust verdict from those; and `brain_doctor`
  fills the cap on `removed-tool-reference` warnings and the per-code
  cap of its `uncertain` stream from readable pages, counts the
  stale-dependency note's `states_changed` and each stale row's
  consumers from the pages and records the caller can read (a withheld
  page is neither a state nor a consumer), runs its concept-gap and
  contradiction detectors over readable preferences and signals only,
  and leaves out an `instruction_file_warnings` entry for a vault-root
  instruction file the caller cannot read; the operator view's
  `instruction_file_warnings` follow the same rule.
- Since v1.70.0 more readers answer at the caller's reach; a local
  caller and the CLI see no change. Below local reach
  `brain_obligation` lists, shows, completes and removes an obligation
  page the caller cannot read exactly as an absent one (`show` answers
  `present: false`, `done` and `remove` refuse with `no obligation`),
  `remove` leaves `archive_path` out of its answer, and `add` still
  refuses a slug whose page exists. `brain_intention` treats a chain the
  caller cannot read the same way (`list` leaves it out, `show` answers
  `present: false`, `move` refuses with `no active intention`), `move`
  leaves `archive_path` out, and `set` refuses a scope whose withheld
  chain exists instead of folding it into a new version. `brain_health`
  computes `concept_gaps`, the `suppressed` counts and the verdict
  over the preferences and signals the caller can read, so a term only
  withheld principles carry is not reported. `brain_trigger`
  `operation="scan"` builds its candidates from readable records only,
  so `candidates` counts none the caller cannot read and the scan
  writes no trigger about such a record; every trigger row and
  transition treats a trigger naming such a record as absent.
  `brain_stale_scan`, `brain_review_candidates` and `brain_retention`
  list no preference or signal the caller cannot read, and
  `brain_retention` counts its `summary` over the rows it returns.
  `brain_review_candidates` plans its dry run over the signals,
  preferences and retired records the caller can read, so its
  `clusters_below_threshold` and `intent_reviews` fold no withheld
  signal, and `brain_intent_review` folds the same readable records.
- Since v1.70.0 `brain_context_receipts` answers at the caller's reach
  for the operator rules. Below local reach a SessionStart injection
  receipt leaves out the `standing-rules` and `scoped-rules` items,
  their source references and every figure that counts or measures
  them (the item count, the whole-text hash and lengths, the total bytes
  and tokens, `scoped_rules_chars` and `budgeted_source_count`), and
  `summary` leaves them out of its item totals, counting a receipt left
  with no item in `empty_receipts`. A measured injection receipt whose
  every item was an operator-rule block (a session with no `active.md`
  body) is left out of `list` and `summary` before their limit and fold
  bound, and `show` answers it with `receipt not found`; the `budget`
  block is dropped from a receipt that has no budgeted body left. A
  stored receipt is otherwise returned as recorded, with no visibility
  check at read time.
- Since v1.70.0 `brain_doctor` with `repair` runs the checks behind its
  plan over the pages and records the caller can read, so below local
  reach the `unfixable` counts (the removed-tool cap, the concept gaps)
  are the counts a vault without the withheld pages gives. With `apply`, a
  planned fix whose page is in use or whose records cannot be read whole is
  listed in `repair.leftForLater` with its reason; the next run makes it.
  A fix whose write fails is listed there with `failed: true`, and the
  other fixes are made and listed in `repair.applied`. An entry there with
  `logError` was made and not logged whole: the text says whether the log has
  no entry of it, or has it and only the Markdown page of the day has not.
- Since v1.70.0 `brain_tension`, `brain_lifecycle` and `brain_expire`
  answer at the caller's reach; a local caller and the CLI see no
  change. Below local reach `brain_tension` `detect` reads only the notes
  the caller may read (`scanned_files` counts those) and pairs nothing
  from the others; a persisted tension page carries the stricter
  `visibility` of its two source notes, and `list`, `verify` and `show`,
  `confirm`, `dismiss` and `resolve` treat a tension page the caller
  cannot read as absent (`no tension: <slug>`). `brain_lifecycle`
  `tombstone`, `supersede` and `temporal-replace`, and `brain_expire`,
  refuse a page or record the caller cannot read with the error a
  missing one gets (`note does not exist: <path>`, `no signal or
  preference with id`), before anything is written; `brain_lifecycle`
  `curator` leaves out a row whose key names such a page or record.
- Since v1.70.0 the writers that name a preference, a premise, a
  decision, a label target, a stub source or a chain id answer at the
  caller's reach; a local caller and the CLI see no change. Below local
  reach a page or record the caller cannot read is treated as absent
  before anything is written: `brain_apply_evidence` and the
  `apply_evidence` operation of `brain_write_batch` refuse it as a
  missing preference, `brain_derive_fact` as a missing premise,
  `brain_decision` `show`, `outcome` and `rate` with `no decision:
  <slug>` (and `list`, `compare`, `history`, `recall` and `similar`
  leave it out; a title resolves past a withheld page without reading
  it, so the refusal names the title's own slug, and `record` or
  `resolve` of a title whose only page is a withheld old-slug page
  writes a new page, as over an absent one), `brain_labels` `assign` and `remove` with `note does
  not exist`, `brain_scaffold_stub` as an unknown source (and `list`
  leaves it out), and `brain_lifecycle` `tip` reads it as an unknown id.
  The `brain_feedback` conflict and routing hints score only
  readable preferences and signals, and `brain_design_note` grounds only
  on readable tensions and decisions.
- Since v1.70.0 `brain_dream` serves only a dry run below local reach,
  planned over the records the caller can read; a real pass, a single
  step and the staged lifecycle are refused, and `brain_maintenance`
  `run` is refused too (its `status` still answers). A preference the
  dream pass drafts carries the strictest `visibility` of the signals it
  is drafted from and of the record it supersedes or rebuts, at every
  reach.
- Since v1.70.0 `brain_dead_ends` `list`, `brain_diarize`, `brain_hygiene`
  `mode="refresh"` and `brain_anticipatory_context` answer at the
  caller's reach. Below local reach `brain_dead_ends` lists only readable
  dead ends and `record` leaves out the archived ids; `brain_diarize`
  answers a subject page the caller cannot read as an unknown entity and
  takes no evidence from a source page it cannot read; `refresh` plans,
  re-derives and archives only readable derived pages; and
  `brain_anticipatory_context` builds its bundle for the caller without
  reading or writing the shared cache, answering `cache_state: "miss"`.
- Since v1.72.0 `brain_context_pack` accepts `query_mode: "semantic"`,
  which orders the curated belief notes by the stored vectors of their
  chunks against one embedding of `query` (it still requires `query`).
  The response gains a `semantic` object: `model`, `price_source`,
  `query_tokens`, `estimated_usd` (null when the price is unknown),
  `scored` and `unembedded` (kept candidates with no usable vector, which
  sort after the scored ones within the same tier, then by recency;
  tier still decides first). The
  counts are taken after the reach filter, so a withheld page appears in
  neither. The mode refuses with a stable `error.data.code`: the semantic
  capability codes (`EMBEDDING_DISABLED`, `EMBEDDING_KEY_MISSING`) for a
  blocked tier, `VEC_EXTENSION_UNAVAILABLE`, and `BELIEF_VECTORS_MISSING`
  when no kept candidate has a usable vector, naming
  `o2b search vector-backfill --path Brain/preferences/ --path Brain/retired/ --apply`.
  The query embed is one paid call per request, disclosed in the
  response, and refused with `EMBEDDING_COST_UNPRICED` for a remote
  caller when the model has no known price and `embedding_cost_gate_usd`
  is positive. `query` is capped at 2000 characters in every query mode,
  counted in Unicode code points as the schema's `maxLength` counts them,
  and `brain_search` counts its 2000-character cap the same way.
  `brain_recall_feedback`, which advertised the same cap without checking
  it, now refuses a longer `query` with `INVALID_PARAMS` before it records
  anything. The
  `substring` and `ranked` modes are otherwise unchanged. The embedding spend
  surfaces also change: `EMBEDDING_COST_UNPRICED` joins the stable error
  codes (an embedding run refused under a positive cost gate because the
  model has no known price), `brain_maintenance` spend receipts carry
  `price_source` with a null `estimated_usd` for an unknown price. No new
  tool.
- Since v1.73.0 every paid query embed passes one gate. Under a positive
  `embedding_cost_gate_usd`, a caller that is not local is refused the
  query embed of a model with no known price before any provider call:
  `brain_search` with an explicit semantic request fails with
  `EMBEDDING_COST_UNPRICED`, and a hybrid search (also inside
  `brain_recall_feedback`, `brain_file_context`, `brain_eval`,
  `brain_benchmark` and `brain_tune`) falls back to keyword-only with
  `semantic-cost-unpriced` in its retrieval trail. A query longer than
  the effective embedding input window (`embedding_input_window_tokens`,
  then the curated model table, then unknown, which cuts nothing) is embedded
  by a part of it (`semantic-query-shortened`), and a part that still exceeds
  the window is cut to its end (`semantic-query-truncated`); when the
  instruction prefix
  alone fills the window, an explicit semantic search and the
  `brain_context_pack` semantic belief order refuse with `INVALID_INPUT`,
  and a hybrid search falls back to keyword-only with
  `semantic-query-empty-fit`.
  `brain_context_pack` resolves an omitted reach to remote like every
  other reader, and its `semantic.query_tokens` counts the text actually
  sent, instruction prefix included. `brain_recall_feedback` returns an
  additive `degraded` array with the re-run's degradation codes (empty
  when nothing narrowed it), and a feedback event whose re-run lost the
  semantic lane records zero layer contributions, so the learned weights
  do not learn from a keyword-only answer. `brain_benchmark`, `brain_eval`
  and `brain_tune` reports carry a `degraded` union (and per query or per
  grid row) when a run measured a smaller system than the configured one,
  and `brain_tune` refuses to save a winner measured with the semantic
  lane missing: `EMBEDDING_COST_UNPRICED` for the cost gate,
  `EMBEDDING_KEY_MISSING` or `EMBEDDING_DISABLED` for a blocked tier,
  `EMBEDDING_PROVIDER_HTTP` when the provider did not answer, and the
  same `EMBEDDING_PROVIDER_HTTP` for any other stop that left the hybrid
  caller keyword-only (the composite deadline, an empty query vector, an
  empty fit recorded as `semantic-query-empty-fit`), with a remedy naming `search_hybrid_deadline_ms` or the
  input window. Each refusal names the remedy.
- Since v1.74.0 a context-driven retire (`superseded-by-context`,
  `rebutted`, `quarantine-violated`, `user-rejected`) can name the active
  preferences that resemble it. With the config key
  `near_duplicate_retire_siblings_enabled`
  (`OPEN_SECOND_BRAIN_NEAR_DUPLICATE_RETIRE_SIBLINGS_ENABLED`, default
  off) set to `"true"`, `brain_review_candidates` gains an additive
  `retire_siblings` array of `{ retiring_id, sibling_id, score, method }`
  pairs, the dream run summary - the CLI `o2b brain dream --json` and the
  `brain_dream` tool response alike - carries the lexical pairs under the
  same
  key, and `o2b brain reject` lists the siblings of the rejected
  preference with the command that rejects each (`--json` adds
  `retire_siblings`). Decay retires and merges nominate nothing, a retire
  the confirmed-evidence gate holds back nominates nothing, and nothing
  is retired by the list: each pair is accepted through an existing verb
  (`brain_apply_evidence` with `result: outdated`, or `o2b brain
  reject`). Lexical pairs score at least 0.7 Jaccard on the principle.
  With a search config, `brain_review_candidates` also compares the
  stored vectors of the retiring and sibling preferences, at zero
  embedding spend, and adds pairs at 0.92 cosine or above as
  `method: "embedding"`; `retire_siblings_semantic` reports that tier's
  outcome (`used`, `index_missing`, `vec_unavailable`, `not_embedded`,
  `model_mismatch`, `index_unavailable` - the index exists but could not
  be opened or read, in which case the lexical pairs still come back and
  the search error code lands in `retire_siblings_semantic_detail`, a
  field that appears only for that outcome and never carries a message
  or a path). A pair is kept only when the caller may read both
  preferences, and the stored-vector tier probes only the retires
  `would_retire` keeps, so neither field reflects a withheld page.
  `brain_extract_signals` now carries each mined turn's stored
  `timestamp` on its `turns_mined` entries (`""` when the source has
  none) and in the prompt lines; the envelope asks for a time bound as
  an ISO 8601 date or interval resolved against the stating turn's
  timestamp, which the dream pass turns into `valid_from` /
  `valid_until`. A payload in which two items share a `topic` is refused
  whole, naming both items. No new tool.
- Since v1.91.0 `brain_pledge` and `brain_intake_pledges` answer at the
  caller's reach: below local reach a withheld pledge page answers `show`
  as absent (`present: false`), drops from `list`, and `fulfill`/`remove`
  refuse with the same `no pledge` error an absent slug gets, with the
  archive name left out of a withheld `remove` answer. An intake whose
  `source` names a page the caller cannot read is refused whole, before
  any write. A stated limit: a readable page may name a private page in
  its own words, and they are not rewritten - a stored pledge cites bytes
  its source contained, not a privacy guarantee over every name the source
  spelled.
- `brain_context_pack` and `brain_anticipatory_context` leave out, below local reach, what the links
  on a readable page name when the caller may not read that page: the link
  and its label give way to `(link withheld)`, for a page that is gone as
  well, and such a page is no longer listed in `evidence_refs`. A page is
  found by its path, its name or an alias. A link into the page itself or to
  a file that is there, a footnote and a link to a page the caller may read
  stay as written; inside code only a `[[...]]` that names a page the caller
  may not read gives way.
  `brain_context_receipts` and the evidence check of
  `brain_context_pack_outcome` judge a stored receipt when it is read: an
  item that names such a page is left out, and with it the hash, the
  length, the budget and the skip count of the whole pack. A name written
  in another way than by a link stays, and `brain_search` shows the links of a
  readable page as they are written.
- `brain_context` answers below local reach without `vault_instruction` when
  the instruction file is private, when its visibility cannot be told or when
  it cannot be read; `vault_instruction_error` is not given there for such a
  file. `lines` counts the text as it is shown.
- The text of a `<private>...</private>` region of a readable page gives way,
  below local reach, to `***PRIVATE***` in tool results, resource bodies and
  refusals. A search row, a card or a chunk that starts or ends inside a region
  is judged by the page it was cut from, for `global: true` by the page in its
  own vault; when that page cannot be read, the row has no text. Reports made of
  links, tags and headings leave out those of a region, and the tag reports of
  `brain_hygiene` leave out a file that is not UTF-8 text. Limits: a page is still
  found by the words of its region; text that was marked, changed or taken out
  since follows at the next index run; and a line that stands both inside and
  outside a region can be left out in both places.
- Below local reach these tools do not replace a text that holds a private
  region: `brain_update_note` and the update of `brain_write_batch` (the body, and a
  frontmatter value that holds one), an `overwrite` of `brain_write_session`,
  a second `brain_intention` `set`, `brain_distill_source`,
  `brain_research_report` or `brain_ingest_source` for the same page, `write`,
  `clear` and `replace` of `brain_pinned_context`, and `outcome` and `rate` of
  `brain_decision` for the field they set. `brain_topic` does not replace a
  title, a description or a goal of a shared topic whose latest version is
  private. The refusal is `private_parts_held`, or carries the same sentence
  where a tool has a code of its own, and does not depend on the text that was
  sent. A delete by `brain_note_lifecycle` of a note with such a region, and one by
  `brain_delete_by_source` that would remove a page or an original with one, are
  refused in the same way. Appending stays possible. Not covered: `brain_tension`
  writes its page anew from its own fields, so text added to that page by hand is
  dropped;
  `brain_topic` still writes a new version of an item it was shown, also when a
  later version of that item is private; and a `merge` of topics shows the
  texts of the topic merged into until it is undone. At local reach the same
  refusal meets a text that has the placeholder where the page has the region,
  and a private region given to a tool that does not keep one (`write` of
  `brain_pinned_context`, `outcome` and `rate` of `brain_decision`); pinned text is
  then changed with `replace` and `append`, which leave the region in place.
- Since v1.95.0 `brain_status` carries a `store` group stating what the
  snapshot can honestly measure about the memory store: the search writer
  lock's three-state read (`held` / `free` / `unknown` - a state the
  probe could not take reads `unknown` with a reason, never `free`), the
  held-lock age in milliseconds, the lock path, and `thisCaller:
  "read-only"`; the `writerLockOwner` member is `null` while a lock is
  held, because the lock record carries no identity, and that null is a
  measurement, not an omission. A held lock is informational and never
  flips the snapshot unhealthy. Below local reach the lock PATH is
  withheld (a resolved host path may sit outside the vault) while every
  state field stays.
- Since v1.95.0 the receipt join and the new gates add no MCP tool of
  their own by design: `brain_context_receipts` `show` gains the
  `reply_presence` join on its existing tool (see the table above), the
  dead-letter exit
  (`o2b brain dead-letters` list / show / recover) stays CLI-only, and a
  hook-less agent that needs a commit-blocking validation gate runs
  `o2b brain validate --paths <page>... | --dirty [--strict]` - the same
  write-receipt lint the write path enforces, with the doctor's exit
  contract (errors 1, `--strict` warnings 2, clean 0) as the product.
- On a vault switched to the brain store, `brain_lifecycle` `tombstone`,
  `supersede`, `temporal-replace` and `correct` change the record in the
  store, never a legacy page (whether the legacy tree is still on disk or
  not), and take the record's legacy path, its bare id or `store:<id>` (the
  form `brain_feedback` answers on such a machine). A tombstoned record
  leaves every read surface at once, and `brain_search` also leaves out
  the log events that name it. A target the store does not hold is refused
  with `note does not exist`, and a change a write of higher authority
  outranks (a human decision beside an agent's tombstone) is refused as
  not applied.
- `brain_search` says of every hit which section it stands in and when it is
  from. A row carries `headingPath` and `dates`, a card `heading_path` and
  `dates`. `filed` is when the page came into the brain, with `filed_source`
  `created_at`, `file_time` or `record_time`; `authored` is when it was
  written, `unknown` when nothing states it; `content` is when what it tells
  of took place, with `content_source` `validity`, `date` or `body`, and is
  absent when the text states no such date. Below local reach a heading in a
  private region is left out, and so is a date read from the body of a page
  with such a region. `brain_search_expand` takes the path of a card as
  `section` and returns that section with its subsections; a path the note
  does not have is refused.
- `brain_search` with `since` lists under `before_window` at most three pages
  its text search found that are dated before the start, name no end before
  it and are not among the results, newest first: `path`, `title`, `date`, `source` and, over
  several vaults, `origin`. They are no results and change none, and the key
  is absent when there is none. Below local reach a page with a private
  region is not listed, and no warning about the range names it. The list and
  the warnings of a dated search name only pages the caller may read.
- A query of 500 characters or more, or one longer than the effective
  embedding input window, is embedded by its last question of two words or
  more, else by its last such sentence, else by its end, while the keyword
  lane uses the whole query. One single sentence is shortened by the window
  only, and embedded whole it carries no warning. For a shortened query the
  answer carries a warning, and the retrieval trail records
  `semantic-query-shortened` with `queryChars` and `embeddedChars`. Declared
  `vec` and `hyde` passages are shortened by the window only, which a warning
  says too.
- A `skipped` entry of `brain_context_pack` carries `id`, `path`, `tokens`
  and `reason`. `truncated` is true exactly when an entry was skipped as
  `over-budget`, and `minimum_budget` then is a `max_tokens` that
  skips nothing for the budget, and the smallest one unless the tail trim is on. Character limits and the tail trim have their
  own reasons and do not set it. Below local reach both cover only pages the
  caller may read.
- `INDEX_SOURCE_UNREADABLE` says that a rebuild of the index would have lost
  notes it could not read. The message holds numbers and no path; up to twenty
  paths are named on the command line of the machine that holds the brain.
- `brain_context` answers for the project of the folder its caller works in.
  It holds the rules about the owner, the environment and that project, and
  every rule that says nothing certain of another one; which rules count as
  being about another project is in
  ["Active preferences injection"](how-it-works.md#active-preferences-injection).
  A declared child session is also spared the rules on the owner's identity,
  tone and personal projects. With `scope` `all` it holds the rules of every
  project, as every answer through 2.7.1 did. The field `rules` says which
  `scope` the answer holds, the `project` (`null` outside every project),
  under `left_out` how many rules are missing because they are about another
  project (`other_project`) or because the session's role has no use for them
  (`role`), and in `note` whether any is missing and then how to get all of them. When rules are missing,
  `content` ends the digest with one line that says the same and, when some are
  about another project, asks to read those before work in its folder. `counts` counts
  what `content` holds. Over HTTP the caller's folder is not
  known: no rule is left out for its project, and `scope` says `all`. `Brain/active.md` keeps the rules of every project.
