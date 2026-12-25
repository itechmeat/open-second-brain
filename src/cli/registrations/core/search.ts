/** Commands registered by the planned module `core/search`. */

import { command, flag, runnable } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 9,
    node: command("query", "Read preferences, topics, and logs", [
      flag("vault", "string"),
      flag("preference", "string"),
      flag("topic", "string"),
      flag("since", "string"),
      flag("at", "string"),
      flag("show-expired", "boolean"),
    ]),
  },
  {
    parent: "brain",
    position: 39,
    node: command("activation", "Activation event store: status and sweep"),
  },
  {
    parent: "brain",
    position: 51,
    node: command(
      "changes",
      "List brain store record ids new since a watermark, grouped by stream, scope and topic",
      [
        flag("vault", "string"),
        flag("since", "string"),
        flag("limit", "string"),
        flag("json", "boolean"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 80,
    node: command("file-context", "Surface prior vault work that mentions a file path"),
  },
  {
    parent: "brain",
    position: 81,
    node: command("benchmark", "Score recall quality against a fixed query dataset"),
  },
  {
    parent: "brain",
    position: 82,
    node: command("tune", "Grid-evaluate and persist self-tuning recall parameters"),
  },
  {
    parent: "brain",
    position: 84,
    node: command(
      "sgrep",
      "Grep-shaped Brain search over the normal search pipeline (path:line: output)",
    ),
  },
  {
    parent: "brain",
    position: 87,
    node: command("bench", "Memory quality benchmark over a disposable fixture vault"),
  },
  {
    parent: "brain",
    position: 134,
    node: command("recall-telemetry", "List, summarize, or cost opt-in recall telemetry records"),
  },
  {
    parent: "brain",
    position: 135,
    node: command("knowledge-gaps", "Rank recurring queries the vault answers poorly"),
  },
  {
    parent: "",
    position: 21,
    node: runnable(
      "search",
      "Search the vault index",
      [],
      [
        // Declared in the order `cmdSearchQuery` parses them. There is no
        // per-verb `--help` for the search verbs, so `o2b help` is the only
        // place these are discoverable; a partial list here reads as
        // complete, so the whole `parseFlags` schema is modelled and
        // `tests/cli/search-query-flag-manifest.test.ts` holds it to that.
        command("query", "Search the vault index", [
          flag("vault", "string"),
          flag("config", "string"),
          flag("db", "string"),
          flag("limit", "string"),
          flag("semantic", "boolean"),
          flag("keyword-only", "boolean"),
          flag("match-mode", "string"),
          flag("kind", "string"),
          flag("source", "string"),
          flag("path", "string"),
          flag("keyword-weight", "string"),
          flag("semantic-weight", "string"),
          flag("auto-refresh", "boolean"),
          flag("property", "string-array"),
          flag("degree", "string-array"),
          flag("visibility", "string-array"),
          flag("agent-scope", "string"),
          flag("query-doc", "string"),
          flag("expand", "boolean"),
          flag("disclosure", "string"),
          flag("profile", "string"),
          flag("evidence-pack", "boolean"),
          flag("include-superseded", "boolean"),
          flag("since", "string"),
          flag("until", "string"),
          flag("global", "boolean"),
          flag("no-record-access", "boolean"),
          flag("verbose", "boolean"),
          flag("explain", "boolean"),
        ]),
        // Both builders declare their whole `parseFlags` schema for the
        // same reason `query` does, and `tests/cli/search-query-flag-manifest.test.ts`
        // holds all three to it: `--cron-template` and `--interval` were
        // parsed by `reindex` and advertised nowhere, so neither help nor
        // completions could offer the recipe this CLI knows how to print.
        command("index", "Incrementally update the search index", [
          flag("vault", "string"),
          flag("config", "string"),
          flag("db", "string"),
          flag("embeddings", "boolean"),
          flag("force", "boolean"),
          flag("force-cost", "boolean"),
          flag("concurrency", "string"),
          flag("verbose", "boolean"),
          flag("progress", "boolean"),
          flag("freshen", "string"),
          flag("freshen-state", "string"),
          flag("unrecorded", "boolean"),
        ]),
        command("reindex", "Rebuild the search index", [
          flag("vault", "string"),
          flag("config", "string"),
          flag("db", "string"),
          flag("embeddings", "boolean"),
          flag("force-cost", "boolean"),
          flag("concurrency", "string"),
          flag("verbose", "boolean"),
          flag("progress", "boolean"),
          flag("cron-template", "boolean"),
          flag("interval", "string"),
          flag("format", "string"),
          flag("self-heal", "string"),
          flag("unrecorded", "boolean"),
          flag("skip-unreadable", "boolean"),
        ]),
        command("watch", "Watch the vault and incrementally sync the index on .md edits"),
        command("status", "Print search index status"),
        command(
          "check",
          "Run search pre-flight diagnostics; --integrity adds a full structural scan of the index file, --no-probe skips the live embedding-provider call",
          // The whole schema, for the reason the three verbs above give:
          // the vault-addressing triple was parsed here and advertised
          // nowhere, so `o2b help --json` - the only discovery surface
          // these verbs have - said this verb took nothing but --json.
          [
            flag("vault", "string"),
            flag("config", "string"),
            flag("db", "string"),
            flag("integrity", "boolean"),
            flag("no-probe", "boolean"),
          ],
        ),
        command("provider", "Manage embedding provider profiles"),
        command("expand", "Drill a search card into the fuller note and its raw chunk transcript", [
          flag("vault", "string"),
          flag("config", "string"),
          flag("db", "string"),
          flag("chunk", "string"),
          flag("raw-limit", "string"),
          flag("cursor", "string"),
          flag("section", "string"),
          flag("agent-scope", "string"),
          flag("visibility", "string-array"),
          flag("session-scope", "string"),
          flag("project-scope", "string"),
        ]),
        command("focus", "Set, show, or clear the session recall focus bias"),
        command("feedback", "Record a relevance verdict for one recall result"),
        command("weights", "Show or reset the learned hybrid ranking weights"),
        command("rerank-provider", "Manage reranker provider profiles"),
        command("rerank-fit", "Diagnose whether the configured reranker fits this vault's queries"),
        command(
          "rerank-eval",
          "Benchmark rerank off against a reranker kind over a labelled dataset (hit@k and MRR deltas)",
          [
            flag("vault", "string"),
            flag("config", "string"),
            flag("db", "string"),
            flag("dataset", "string"),
            flag("kind", "string"),
            flag("k", "string"),
            flag("compare-local", "boolean"),
          ],
        ),
        command("plan", "Preview the should-read shortlist for a query without reading the notes"),
        // The whole schema, for the reason the neighbours give: this
        // family has no per-verb `--help`, so an unmodelled flag is
        // unreachable from help and from completions alike.
        command(
          "restamp",
          "Record this build's sqlite-vec version as the one the stored vectors are accepted under (dry-run unless --apply; refuses a model or dimension disagreement)",
          [
            flag("vault", "string"),
            flag("config", "string"),
            flag("db", "string"),
            flag("apply", "boolean"),
          ],
        ),
        command(
          "set-aside",
          "Move a parked index (bak or old) with its -wal, -shm and -journal files into <index folder>/set-aside/ (dry-run unless --apply; deletes nothing)",
          [
            flag("vault", "string"),
            flag("config", "string"),
            flag("db", "string"),
            flag("apply", "boolean"),
          ],
        ),
        // Both `schema` subcommands parse `--json` (export also `--stdout`),
        // so the inherited stand-in covers the one and `stdout` is declared
        // here; `tests/cli/search-query-flag-manifest.test.ts` holds this
        // row to both parse schemas like every sibling above.
        command(
          "schema",
          "Export or check the versioned search-query JSON Schema artifact (check exits 2 on drift from the descriptor)",
          [flag("stdout", "boolean")],
        ),
        // The whole `parseFlags` schema, for the reason the two builders
        // above give: there is no per-verb `--help` on this family, so a
        // flag the manifest does not model is a flag neither help nor
        // completions can offer. `--progress` arrived here last and would
        // have been the third such flag.
        command(
          "vector-backfill",
          "Compute vectors for indexed chunks that have none (dry-run unless --apply)",
          [
            flag("vault", "string"),
            flag("config", "string"),
            flag("db", "string"),
            flag("apply", "boolean"),
            flag("force-cost", "boolean"),
            flag("path", "string-array"),
            flag("progress", "boolean"),
          ],
        ),
        command(
          "event-anchor-backfill",
          "Resolve event anchors for indexed documents that have none (dry-run unless --apply)",
        ),
        command(
          "properties",
          "List the frontmatter keys of the notes (no store records) a search can filter by, with types, values and page counts (--key lists every value of one key)",
          [
            flag("vault", "string"),
            flag("config", "string"),
            flag("db", "string"),
            flag("visibility", "string-array"),
            flag("agent-scope", "string"),
            flag("session-scope", "string"),
            flag("project-scope", "string"),
            flag("limit", "string"),
            flag("cursor", "string"),
            flag("key", "string"),
            flag("min-count", "string"),
          ],
        ),
        command(
          "comments",
          "List path, line and text of the HTML comments in the notes (no store records), outside code fences (--text keeps those that hold a text)",
          [
            flag("vault", "string"),
            flag("config", "string"),
            flag("db", "string"),
            flag("visibility", "string-array"),
            flag("agent-scope", "string"),
            flag("session-scope", "string"),
            flag("project-scope", "string"),
            flag("limit", "string"),
            flag("cursor", "string"),
            flag("text", "string"),
          ],
        ),
      ],
    ),
  },
];
