# Architecture

Open Second Brain is organized around a stable core and multiple runtime adapters.

## Layers

```text
Agent runtime
  -> runtime adapter/plugin
    -> skills and commands
      -> CLI/core library
        -> brain store, vault files and local config
```

The diagram of how each client reaches the core:

```mermaid
flowchart LR
    subgraph Clients["Agent clients"]
        Plug["Plugins: Claude Code, Codex,<br/>Hermes, opencode, Grok Build"]
        Mcp["MCP config: kiro, Copilot CLI,<br/>Gemini CLI, ZCode, any MCP host"]
        Claw["OpenClaw<br/>in-process plugin"]
        Cliu["Aider, Pi<br/>CLI and context file"]
    end
    subgraph Product["Open Second Brain"]
        Srv["MCP servers<br/>open-second-brain, open-second-brain-writer"]
        Hooks["Lifecycle hooks<br/>o2b-hook"]
        Cli["CLI<br/>o2b"]
        Core["Core"]
    end
    subgraph Data["Your data"]
        Store[("Brain store<br/>shared + private partitions")]
        View["Human view<br/>Markdown pages"]
        Notes["Your vault notes"]
    end
    Plug --> Srv
    Plug --> Hooks
    Mcp --> Srv
    Claw --> Core
    Cliu --> Cli
    Srv --> Core
    Hooks --> Core
    Cli --> Core
    Core --> Store
    Core -->|view writer only| View
    Core -. reads, writes a named note on request .-> Notes
```

Each client reaches the same core through a plugin, an MCP registration or
the CLI. The core keeps its records in the brain store, by default the
vault's hidden `.open-second-brain-store/` folder that a sync of the vault
carries when it carries hidden folders, and that no note tool reads
([`brain-store.md`](brain-store.md)); one machine, the view writer, renders
the human view. Your notes are read; the note tools write one only at a path
the caller names. A vault from 1.x that has not moved to the store keeps the
legacy `Brain/` tree described under [Vault layout](#vault-layout).

Two roles are held by one machine each, and they are separate. The **view
writer** renders the human view; the **dream owner** (one agent
installation on one device) runs live dream passes. Both start on the
installation that creates the brain and move independently:
`o2b view writer --here` and `o2b dream owner --here`.

The layers above are the runtime path from a client to the core. How the
source tree itself is divided into modules, and the source layers with
their import directions, are in
[`module-conventions.md`](module-conventions.md).

The brain store's protocol has one door, the storage module
`core/store-engine` (`src/core/store-engine/index.ts`): location checks,
identity inspection, initialisation, both opens, the clock reservation
and append protocol, shard listing and reads, reads by path, stream
reads, receive floors, own-append evidence and the verified-prefix
memory, each given its store, state directory, resources and (for
writes) its device, lock services and admission explicitly. Its promises are in
[`modules/core/store-engine.md`](modules/core/store-engine.md); the older
store files that still hold other subjects, and who takes each, are listed
in [`module-store-remainder.md`](module-store-remainder.md).

## Core responsibilities

The core (`src/core/`) provides deterministic operations for:

- locating and validating configuration;
- configuring a machine and creating the brain store (`o2b setup`, `o2b init`, `o2b store init`);
- recording taste signals, applied-evidence, and narrative milestones into `Brain/log/<YYYY-MM-DD>.md` (plus a JSONL sidecar);
- running the `dream` learning pass on the dream owner's device, started by the first session of the day there (deterministic counting and state changes; work that needs a model waits in the dream work queue for the decision model or the user's dream agent, see [`dream.md`](dream.md));
- exporting redacted config snapshots;
- checking vault health (`o2b brain doctor`);
- querying preferences, signals, and link-graph relationships through the MCP and CLI surface.

The core does not depend on Hermes, Claude Code, Codex, OpenClaw, or Obsidian internals.

## Runtime adapters

### Hermes adapter

The Hermes adapter can be a real runtime plugin:

```text
plugins/hermes/
  plugin.yaml
  __init__.py
```

Possible responsibilities:

- register available hooks;
- check configuration at gateway startup;
- expose readiness diagnostics;
- connect Hermes session metadata to Open Second Brain profiles;
- optionally add event capture hooks when safe and explicit.

The Hermes adapter must not silently change model routing, write secrets, or mutate unrelated vault areas.

### Claude Code adapter

Claude Code support should be packaged through plugin metadata and bundled skills/commands.

The adapter should focus on:

- installing skills;
- exposing slash-command style workflows where supported;
- optionally configuring hooks;
- optionally declaring MCP configuration in later versions.

### Codex adapter

Codex support has two halves. The distribution half is a plugin:

```text
.codex-plugin/plugin.json   # declares "skills": "./skills" and "hooks": "./hooks/hooks.json"
skills/
hooks/hooks.json
```

The MCP half is a runtime install adapter
(`src/core/install/adapters/codex.ts`), reached the same way every other
adapter-backed runtime is: `o2b install --target codex --apply`. It has two
paths into the same file. With the `codex` binary on PATH it drives
`codex mcp add`, which persists the servers into `$CODEX_HOME/config.toml`;
without it, it merges the two `[mcp_servers.*]` tables into that file
directly, leaving every unrelated table byte-for-byte intact.

`verify` therefore asks two different questions of one file. In fallback
mode this build serialised the tables, so any edit is drift. In subprocess
mode the Codex CLI serialised them in a layout this build has no published
grammar for, so `verify` checks only that the two tables are still DECLARED
and lets `codex mcp list` answer whether the host is actually serving them.
Both the file half and the probe half resolve `CODEX_HOME` from the
adapter's own injected environment, so a relocated Codex home cannot verify
against the operator's real `~/.codex`. Operator steps:
[`install/codex.md`](../install/codex.md).

### OpenClaw adapter

OpenClaw discovers Open Second Brain as a Native plugin via the
`openclaw.extensions` entry in `package.json`. The entry
(`src/openclaw/index.ts`) reads and writes the vault directory
directly with `node:fs` / `node:path`; no subprocess is spawned, so
the OpenClaw security scanner (which blocks `child_process` imports)
accepts the plugin.

Installation (always installs the latest from `main`; do not append `@v...`):

```bash
openclaw plugins install git:github.com/itechmeat/open-second-brain
```

The OpenClaw adapter must remain compatible with the Hermes, Claude
Code, and Codex adapters. The `o2b mcp` MCP server is the canonical
way for any runtime to reach the writer / reader tools.

## Configuration model

Open Second Brain separates immutable package code from mutable user configuration and data.

### Machine-local config

Machine-local config points a runtime to a vault and environment profile.

Suggested path:

```text
$OPEN_SECOND_BRAIN_CONFIG
~/.config/open-second-brain/config.yaml
```

Example:

```yaml
vault: <absolute-path-to-Obsidian-vault>
agent_name: <chosen-agent-name>
timezone: UTC
store_root: ~/brain-store
view_target: ~/views
```

It is a plain `key: value` file. `o2b setup` and `o2b init` write the
first keys; `store_root` and `view_target` are optional (the store has a
per-user default, and with no `view_target` no page is rendered). Machine
settings of dream, such as `dream_agent_command`, live here too and are
never shared between machines. `scratch_brain: true` says that the brain
this file names is one for trying things out: there the owner's commands
run without a terminal
([cli-reference.md](cli-reference.md#the-owners-commands)). It counts for
nothing when the file names the brain of the account's own config file or
lies beside that file.

Machine-local config may contain absolute paths. It must not contain secrets.

A setting comes from the environment of the process or from this file, never
from the settings files of the folder a command, a hook or a tool server
starts in. An agent host starts them in the project it has open, and Bun by
itself would read that folder's `.env` files, `bunfig.toml`, `tsconfig.json`
and `.npmrc`. Every start of our own code therefore hands Bun an empty file
in place of each and turns its automatic install off:

```text
bun run --no-install --config=/dev/null --env-file=/dev/null --tsconfig-override=/dev/null <entry>
```

On Windows the empty file is `scripts\_empty-settings`. To load variables
from a file on purpose, export them in the shell, or set
`BUN_OPTIONS="--env-file=<file>"` for the command (Bun 1.2.15 or newer).

Two gaps remain, and each has a step that closes it:

- Bun up to 1.2.18 accepts the `tsconfig.json` flag without effect; from
  1.2.19 on it works. Update Bun.
- Bun itself starts `o2b`, `o2b-mcp` and `o2b-hook` of an install from the
  npm registry (`bin/*.js`): that first process still reads the folder's
  files before it starts the real one with the flags. `o2b install-cli`
  links launchers that carry the flags into `~/.local/bin`
  (`%USERPROFILE%\.local\bin` on Windows). They are used when that folder
  stands before the one of npm or Bun on `PATH`.

Host registrations written by `o2b install` carry the flags from the start.
One of an earlier release, written for Grok Build or by an install from
the npm registry, gets them with `o2b update`, and `o2b doctor` names it
until then (`host_registrations`). For every host our server entries are told
from an edit by their content and not by the time of the file, and a switch
the host keeps in an entry stays. The exception is a registration that Copilot
CLI holds itself: its command line does not say what an entry holds, so an
update registers both servers anew for the brain it runs for, and leaves them
alone only where one of the two, or both, were taken out there. The hooks of Grok Build
are told from an edit by the time of their file where an earlier release
recorded none of their text. An entry the user changed by hand is kept;
while its commands lack the flags, or while it names a program that is gone,
`o2b doctor` counts it as a fault and names the `--force` command that writes
it again. A host that was registered for another brain since, one with a
record of its own, stays with that brain, except in such a registration of
Copilot CLI: `o2b update` names the brain and the `o2b install` command that
updates the host there, and so does `o2b doctor` while its commands lack the flags.

On Linux and macOS, Bun 1.2.19 to 1.4.2 prints one line on standard error
at every start with these flags, `Internal error: directory mismatch for
directory "/dev/null"`. It changes nothing; Bun 1.4.3 no longer prints it.

The folder can still choose among the brains of this machine, but only when
its user linked it here: a `.o2b-vault.json` is followed when the
`projects.json` beside the configuration file holds the same link, which
`o2b brain project link` records. Any other pointer counts as absent, also
for the name of the project. That includes one that git carried into a
second clone or into a worktree outside the linked folder. The person is
told once, with the command that links it, on a terminal or
through the message Claude Code and Codex show to their user and not to the
model.

### Vault-portable config

Vault-portable config lives at `<vault>/Brain/_brain.yaml` and travels
with backup/sync. It describes:

- schema version + dream / retire / confidence / snapshot thresholds;
- optional `notes.read_paths` (user-authored folders the agent may read);
- optional `temporal:`, `link_graph:`, `guardrails:`, `discipline_report:` tuning blocks;
- an optional `health:` block tuning the semantic lints, the remediation
  step cap, the `silence_before` watermark, and the derived-page freshness
  ceiling (`materialize_max_age_days`, default 30 days). Its day and count
  keys must each be a positive integer; a zero or a fraction is an explicit
  config error at load, never a clamped default;
- optional `integrity:` gates (`owner_scope_delivery`, `embedding_abi`,
  `pack_validity_seconds`) that decide where a mismatch is reported and
  where it is refused;
- `vault.ignore_paths` (exclusion policy for every vault walker) and the
  optional `vault.include_paths` allowlist. A path is in scope when it is
  not excluded AND, if an allowlist is declared, under one of its roots;
  absent, the allowlist changes nothing. The two compose in that order —
  an allowlist narrows, it never re-includes an exclusion. An empty
  `include_paths` is refused at parse time (it would be an off switch on
  indexing, not a boundary); an empty `ignore_paths` keeps its meaning of
  "exclude nothing" but a fixed core: the folders of the brain store and of
  version control, and those that keep keys, such as `.ssh`, are never
  indexed or listed, also through a link. Both keys share one grammar: no slash is a bare name
  matched at any depth, a slash is a vault-relative path matched exactly;
- an optional `install:` block with the two settings that parameterise
  GENERATED install output: `tool_profile` (the MCP tool surface a
  generated registration selects) and `hook_timeout_seconds` (1–600, the
  cap on a generated lifecycle hook entry). They live here rather than in
  the machine-local config because install verification works by
  RE-CONSTRUCTION rather than a stored hash: a knob only one machine could
  see would make the other report drift it cannot explain and re-apply a
  file that was already correct. This block therefore OUTRANKS the
  machine-local `mcp_tool_profile` / `install_hook_timeout_seconds` keys,
  and an unreadable `_brain.yaml` refuses the resolution rather than
  falling back to a default the operator never chose;
- optional `write_binding.path_prefixes` (where a CALLER-NAMED write may
  land: `brain_create_note`, `brain_update_note`, `brain_append_note`,
  `brain_write_batch`). This is a write boundary over caller-named paths,
  not a security boundary and not per-agent — its authority is this file,
  which no tool call can rewrite, and it reads no caller identity. Writes
  whose destination is derived rather than named are outside it; the
  boundary is recorded in `tests/core/architecture/write-site-census.test.ts`.

It must not contain secrets.

## Backup model

Open Second Brain should assume the vault is the primary portable backup unit.

Recommended behavior:

- vault-portable config is backed up with the vault;
- machine-local config can be regenerated with `o2b init --adopt-vault`;
- `o2b export-config` writes a redacted machine snapshot into the vault;
- secrets are excluded and represented as `***REDACTED***` only when needed.

What "the vault" contains is enumerated rather than assumed.
`src/core/state/surfaces.ts` declares every durable location this build
keeps INSIDE a vault — 44 of them — each with the layer that can move it
and what its loss costs, split into `derived` (rebuildable, so deleting it
costs time) and `vault-content` (the memory itself, permanent without a
backup). `o2b state status` measures that catalogue against one vault and
the `vault_health` MCP tool carries the same value; `o2b state migrate`
is the one operation that changes where a surface lives, and it binds every
byte it moves with a digest manifest so the move is reversible. The sibling
population — what this build can leave OUTSIDE a vault — is
`src/core/install/ownership.ts`, reported by the ownership statement
`o2b install --target <t> --apply` prints.

## Vault layout

The agent owns one directory in the vault for its own artefacts:
`Brain/`. User-authored notes (daily journals, weekly notes) live
wherever the operator names them; the agent reads those paths only when
they are listed in `notes.read_paths`.

Two operations reach user space, both of them operator-invoked and named
here rather than implied. `brain_note_lifecycle` moves, renames, archives
and deletes a note at a path the caller supplies, and rewrites inbound
`[[wikilink]]` references to it across the vault. Its `archive` action
moves the note to `Archive/<original path>` — a second top-level
directory, because the note is user content and `Brain/` is refused for
every note path, source and destination alike. **An operator whose backup
rule covers only `Brain/` should extend it to `Archive/`.** The rewrite
pass never writes outside the vault, never writes a path `vault.ignore_paths`
or `vault.include_paths` excludes, and never rewrites `Brain/log/`, which
is an append-only record of what was said at a time.

An export refuses in two cases rather than writing something misleading.
A payload the redactor could only partially scan refuses, because a file
that was scanned in part cannot claim to be clean. And a secret-shaped
**identifier** — a filename, an id, a mapping key — refuses rather than
being redacted, because redacting an identifier does not hide it, it
renames it: two notes whose names both redact to the same placeholder
collapse onto one path and one of the bodies is lost. A placeholder in a
payload is a redaction; a placeholder in an identifier is a lost identity.
A word the owner declared is no such case: each spelling gets a number of its
own for the whole export, so two names stay two and a link meets its page, and
no export is refused for one.

```text
Brain/
  _brain.yaml              # schema + thresholds + notes.read_paths (validated by o2b brain doctor)
  _BRAIN.md                # operating manual for agents (rendered by o2b brain init)
  active.md                # derived digest, auto-regenerated
  inbox/                   # raw taste signals, sig-<date>-<slug>.md
    processed/             # signals already folded into a preference
    archived/              # unconsumed signals older than dream.contradiction_window_days
  preferences/             # active rules: pref-<slug>.md, status unconfirmed | confirmed
  retired/                 # ret-<slug>.md with retired_reason
  log/                     # YYYY-MM-DD.md, append-only event log (dream / apply-evidence / etc.)
  .snapshots/              # <run_id>.tar.zst, pre-run snapshots for o2b brain rollback
                           # plus hygiene-<date>/ archives (pages moved, never deleted)
  .state/                  # machine state, excluded from indexing (since v1.3.0):
                           #   session-lineage.jsonl (compression-chain ledger)
                           #   anticipatory/<root>.json (hook-warmed context cache)
```

This layout is intentionally agent-owned: every artefact Open Second
Brain generates lives under `Brain/`. User-authored content elsewhere in
the vault stays under operator control and is read-only to the agent's
own passes; the note-lifecycle verbs above are the one surface that
writes it, and they act only on a path the caller named.

## Brain layer

Three architectural invariants:

- **Filesystem-first.** No database server, no daemon. The brain store is append-only files with a documented format, and a legacy `Brain/` tree is plain Markdown with YAML frontmatter; backup is a copy. Dream itself starts from a session's day check as one detached worker that exits when the pass is done. Background work is started only by agent activity and exits when done: the search index is refreshed by a short detached run a stale read starts (freshen on read) - an applied note-lifecycle write claims one the same way - never by a resident process. The one resident process, behind `OPEN_SECOND_BRAIN_SHARED_SERVER=on` (off by default), is the shared MCP process: at most one per OS user, code root, version and machine config, started on demand by a session's forwarder and exiting by itself after `mcp_shared_idle_exit_s` with no connection ([`docs/mcp.md`](mcp.md#shared-server-behind-open_second_brain_shared_server-off-by-default)). With the switch on, the pulse board's watch service is a module of that process: `o2b brain pulse watch` (the installer's unit) holds it and keeps it from its idle exit, and a process a session started runs the module only where no unit runs the service; one service per store either way, by the service's own claim. Each session's connection is served as a plain descriptor, not through the runtime's socket layer, and the process starts with the runtime's repeating heap timer off, so an idle shared process wakes a few times a minute. An update hands an older process over (it stops accepting and its watch module, serves its sessions to the end, and exits; [`docs/updating.md`](updating.md#the-shared-mcp-process-across-an-update)). With the switch off the watch service is a separate opt-in service, as before.
- **Deterministic core.** The `dream` algorithm is a pure function of inputs (signals, preferences, log, configuration, the window's time, and the recorded answers of the dream work queue). The core asks no model for text itself: closed questions go to the optional decision model chain, and wording goes to the user's own agent, which the dream worker starts with the configured `dream_agent_command` in a short session limited to the `dream-executor` MCP profile. Unanswered work waits; no fixed rule stands in for it. External judgment (the bench judge, the hygiene conflict resolver) goes through one sanctioned fail-open boundary: the operator-configured command bridge (`src/core/reliability/command-bridge.ts`).
- **Pre-run snapshot + atomic per-file writes.** Each `dream` run takes a `.snapshots/<run_id>.tar.zst` before any state change (streamed through a staging file, and published under its final name only once complete); per-file writes go through `fs-atomic` (temp + rename). Combined with retention of the most-recent N snapshots, this gives reversible, audit-friendly mutation.

The layered diagram from the top of this document still holds — `Brain/` sits at the same level as the vault files in the bottom layer:

```text
Agent runtime
  -> runtime adapter/plugin
    -> skills and commands (brain-memory skill, open-second-brain skill)
      -> CLI/core library (src/core/brain/*)
        -> vault files: Brain/ (observing memory)
```

Full design: [`docs/plans/2026-05-15-brain-observing-memory.md`](plans/2026-05-15-brain-observing-memory.md).

As of v0.10.10 the always-loaded `open-second-brain-writer` MCP
server hosts one read tool (`brain_context`) alongside the three
writers (`brain_feedback`, `brain_apply_evidence`, `brain_note`).
The reader exists for runtimes without a `SessionStart` hook
(Aider, raw Claude API) — they call it once at session
start to pull the same `Brain/active.md` content the hook-aware
runtimes get auto-injected. The MCP server name is preserved for
backward compatibility with existing client `.mcp.json` entries;
renaming is deferred until a second reader joins the always-load
scope.

## Event log

The Brain event log is append-only. It records operational events,
not polished knowledge.

Storage: `<vault>/Brain/log/<YYYY-MM-DD>.md` (Markdown for human
reading) plus a JSONL sidecar at `<vault>/Brain/log/<YYYY-MM-DD>.jsonl`
(machine-friendly for downstream tooling). Each event kind is one
line per row, written through atomic temp+rename. The shared
redactor strips secret-shaped tokens before write.

## Security rules

Open Second Brain must not store:

- API keys;
- tokens;
- passwords;
- private SSH keys;
- credentials;
- connection strings containing secrets.

If secret-like content appears in input, tools should redact it as `***REDACTED***` before writing.

The redactor (`src/core/redactor.ts`) reads in two levels. Always: a value
under a name that declares a credential, a Bearer token, a JWT and a login
cookie. A cookie is read by its place: a `Cookie:` or `Set-Cookie:` header in
raw text, in JSON or in an HTTP archive, an archive's `cookies` list, and what
follows `--cookie`, or `-b` behind `curl`. A value with no `name=` in it stays,
so the name of a cookie file does. A cookie is also read under a name that
contains the word (`SESSION_COOKIE`, `cookieHeader`, a `cookieJar` list), where a
random value is hidden without a `name=` too, in a header set in bold or in a table, folded over several lines, or copied with the
name on one line and the value on the next. A tree of values, such as an
activity row or an export, is read like the text. The `--json` envelope of a
command without a JSON form of its own also hides tokens of a known vendor
shape, but no other long run, so ids and file names stay. With token redaction on
(exports to a file, the audit trail and the output of `o2b brain secret run`, custom maintenance
tasks) also a bare token: a long run of mixed letters and digits, or one of a
known shape of OpenAI, Stripe, GitHub, Slack, AWS, Google, GitLab, Doppler,
Supabase, Cloudflare or a Telegram bot. It is a safety net, not a proof: a
map of cookie names to values, the lines of a cookie file and a token without a
known shape can pass, and so can a cookie in XML, in url-encoded text or in the
printed form of a program's object.

The owner can add words of their own, such as a client's name, with
`o2b brain redaction add`. The list is the key `secret_patterns` of the machine
configuration. It is applied after the built-in rules, to their result, so it
can hide more and never less. Exports and calls of a decision model hide such a
word with a number for each spelling; continuity rows, the details of audit
rows, parked tool results and stored payloads hide it as `(redacted)`. Fields
that hold an id, a path or a name stay, and in a running text the targets of
links and the paths of notes do. Notes, rules, signals and sources are not changed, and
the network paths below that are not scanned do not use the list. A damaged
entry is skipped and stops no write and no export. What it covers in full:
[words you declare to be hidden](cli-reference.md#words-you-declare-to-be-hidden).

Three more readings hold for all text the redactor sees:

1. A terminal colour code in front of a credential changes nothing.
2. The fragment of a password share link (1Password, Bitwarden Send, Proton
   Pass, Keeper, Yopass) is replaced; its address stays.
3. Token redaction comes on top of the other readings. It is no strict
   superset of them: where several credentials run together without a break, the
   two can divide the text differently.

A table that lists settings (CSV or TSV) has the value of a setting named as a
credential replaced, in the note and in the archived copy. Under a name that only
ends in `key`, a long value with letters and digits is replaced, and an id stays.
A stored activity row has the whole value of a field named as a credential
replaced, whatever its type; under a flag such as `has_password` only a text is
replaced, and a number, a switch or a list stays.

A cookie or a login value that begins like a hexadecimal number (`0x`) is
hidden like any other random value; in a link a whole hexadecimal number
stays.

A tool server can be started to read only (`o2b mcp --read-only`, or the
variable `OPEN_SECOND_BRAIN_MCP_READ_ONLY`). Every call then passes the check
of a token that may only read, whoever makes it and over whichever transport.
The commands of the owner, among them the one that gives a host its writer
back, are refused to an agent's shell. Both keep a well-meant agent from
writing; neither holds a hostile process of the same user that has a shell.

Text that comes from outside also loses its one-time codes and login links
before it is stored: a captured message, a session transcript with the notes,
facts and recall made from it, and an ingested source with its page and its
archived copy. A code is recognised by an English sentence that binds it to a
sign-in, or by the line that binds it to a site; a link by a path that names the
action and a random value after it, or a shorter one in a field such as `token`
or `code`. The source file itself is never changed.

Every path that writes vault content to a destination OUTSIDE the vault - the
export verbs and `o2b export-config` - goes through `src/core/egress/guard.ts`
and is declared in `src/core/egress/registry.ts`, with
`tests/core/architecture/egress-census.test.ts` deriving the population from
source so a new export path cannot ship undeclared. A payload the redactor
could only partially scan refuses the write rather than producing a file that
claims to be clean.

The census derives that population under TWO rules, because a registry whose
membership check is narrower than what it claims to enforce is a label with
nothing behind it. The first rule finds FILE destinations - a destination
parameter plus a raw file write - and it is how `o2b brain explorer --export`
went undeclared: its destination flag was not in the list the rule keys on, so
the site wrote an unredacted vault export past a registry built to prevent
exactly that. The second rule finds NETWORK destinations - a module POSTing
vault-derived bytes to an operator-configured URL - which the first rule
cannot express at all. Under it the embedding endpoint
(`src/core/search/embeddings/openai-compat.ts`) is declared with a reason
stating plainly that chunk bodies leave unscanned. Both rules are proved by
synthetic modules, so each fails the build until the site it finds is
declared.

Five paths send vault-derived bytes to a network destination without passing
the shared redactor - the two embedding providers, the cross-encoder reranker
(which POSTs the query PLUS the candidate documents), the Telegram capture
reply, and the research transport. Each is declared in
`src/core/egress/registry.ts` as `unscanned_network_payload` with the reason
redaction would corrupt rather than protect the result, and
`docs/cli-reference.md` carries the operator-facing table; the census fails if
a sixth appears undeclared or an existing one falls out of that table. A
default install reaches none of them.

The optional decision model (`src/core/decision-model/`, next to the
embedding and rerank providers) is a third outbound model seam and the one
network path that IS scanned: its adapter (`systemone.ts`, registry id
`decision-model-systemone`) passes the whole request body through
`redactForEgress`, and the state builder drops any candidate whose page is
`private` or whose visibility cannot be resolved before anything is built. It
fits the rule that Open Second Brain never calls an LLM the same way the
embedding and rerank calls do: a decision model returns probabilities over
candidates this code produced and never text, the deterministic result stays
canonical and is returned on every failure, and no decision writes to the
vault. Dream's closed questions are the exception to the fallback: they have
no deterministic answer, so a question the decision model does not answer
waits in the dream work queue for the dream agent or a later pass. It is active only when the operator enables it in machine config AND
the named key variable is set (a self-hosted `laya` or `openjev` server on
loopback needs no key); otherwise every code path is the one without
it. Every use goes through `runDecision` (`run.ts`), which owns the modes
(`off`, `shadow`, `enforce`), the daily cost gate and the
`decision_model_call` accounting record. The uses are the rerank kind
`decision-model` (`src/core/search/rerank/decision-model.ts`, which also
carries the advisory `answerable` question), `skills`
(`src/core/surface/skill-attach-decision.ts`), `extract_prefilter`
(`src/core/rules/extract-signals-prefilter.ts`), `dedup` and `tension`
(`pair-verdict.ts`), `labels` (`src/core/claims/label-suggest.ts`) and `recall_inject`
(`src/core/delivery/recall-inject-decision.ts`); each use's evaluation report
lives in `reports/` and is registered in `reports/index.ts`. See
[`docs/decision-models.md`](decision-models.md).

Decision adapters, all behind `makeDecisionProvider` (`provider.ts`, `null`
unless active, loaded lazily) and the shared transport rules in
`transport.ts`: `systemone.ts` (TypeSafe, OpenRouter, Vercel compatible
route, OpenCode Zen, any compatible server, and the self-hosted `laya` and
`openjev` presets on loopback), `vercel-evaluate.ts` (the Vercel AI Gateway
`/v1/evaluate` variant, a field mapping over `systemone.ts`), and
`llm-emulation.ts` (an OpenAI-compatible chat model asked for probabilities
only, registry id `decision-model-llm-emulation`: the one uncalibrated,
generative route, used only when named explicitly and refused in `enforce`
without `decision_model_allow_uncalibrated`). Threshold profiles per model
family live in `questions.ts`; see
[`docs/decision-models/providers.md`](decision-models/providers.md).

Ownership is a boundary only where something writes it. With
`integrity.owner_scope_delivery` on, every production preference writer stamps
the server-resolved agent identity onto a NEW record; a rewrite never re-owns,
so a page created before the gate stays shared rather than being retro-owned
by whoever rewrote it first. With the gate off nothing is stamped and a vault
that never opted in is byte-identical. On the read side a caller-supplied
`agent_scope` naming another owner is REFUSED by name under the gate, never
silently narrowed to the caller's own - a narrowing would leave the caller
believing it had read what it asked for.

The surfaces that take no `agent_scope` argument honour the same gate through
the server-resolved identity. They aggregated their own rows and asked nothing,
so under `fail` they returned another owner's artifact ids, paths, titles and
body prose. Each now filters through `ownerScopeView`, an adapter over the one
ownership rule rather than a second one, and the set spans the tool surface,
the MCP resources surface and one CLI verb. A withheld row is dropped and
nothing counts it: `brain_hygiene`'s per-detector counts, `brain_claims`'
`count` and the timeline's `total` are recomputed over the visible rows, so a
filtered report is indistinguishable from a report over a vault that never held
them. Two surfaces also bound a WRITE rather than only a payload -
`brain_hygiene mode=apply` and `brain_doctor repair` planned against the
unfiltered report, so a caller whose scan correctly returned nothing could
still act on a row it had never been shown. With the gate off every one of
these is byte-identical, because the view short-circuits before it reads a
file.

`warn` is inert on this set, deliberately and now stated where it is
implemented: reporting how many rows `fail` would withhold is itself the
disclosure, so `warn`'s observability here is the `owner:` stamp appearing on
new files, not a count in any response.

A retirement does not always hide a record. A validity-closed predecessor
stays serveable inside its window and a superseded non-tip stays readable;
only a tombstoned record drops out of recall everywhere. Every surface that
serves memory - the search pool after ranking, recall by topic, context
packs, the `Brain/active.md` digest and the dream scan - applies one rule to
a serveable retired row: it is served only beside its chain-tip correction,
resolved and readable at the caller's reach, and dropped otherwise. The drop
is fail-closed, so a row whose correction is missing or out of reach is
indistinguishable from an absent one, and a correction pulled in beside its
predecessor passes the full filter set - status, visibility scope, agent
scope, reach - because a successor the caller could not read on its own must
not enter through the correction door. The predicate
`couplingVerdict` in `src/core/paths/visibility.ts` is the rule's only spelling; the
surfaces differ in what they serve, never in what the rule says.

The enforcement lives in `tests/mcp/agent-scope-matrix.test.ts`, and its shape
is the point rather than its size. One hundred and seventeen classified tools
carry 261 call recipes - one per mode, view or operation, because one executed
view is not an executed classification. Every recipe runs TWICE against the same
two-owner fixture, once with the gate closed and once with it open, and the
classification decides what the open run must show: the 35 recipes classified
as reaching owner-taggable content must surface the marker with the gate off,
which is what stops the closed run from passing vacuously. The other 226 carry
a claim of unreachability, and that claim is executed directly - the marker
must be absent even where nothing is hidden. The first version of this probe
asserted only the closed half, and 81 of its entries were driven against
arguments that named artifacts the fixture never created; they could not have
failed. Those three numbers are pinned as equalities in the same file.
