/** Commands registered by the planned module `core/brain/sessions`. */

import { command, flag } from "../../compose.ts";
import type { CliRegistration } from "../../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "",
    position: 18,
    node: command(
      "aider",
      "Session-bracketing memory wrapper for Aider",
      [],
      [
        command("wrap", "Run Aider bracketed with live memory load + write-back", [
          flag("session-id", "string"),
          flag("aider-bin", "string"),
          flag("chat-history", "string"),
          flag("vault", "string"),
          flag("config", "string"),
        ]),
      ],
    ),
  },
  // Every flag the parser accepts, following the `o2b install`
  // precedent from earlier in this release: advertising a narrower
  // surface than the parser takes is the discoverability dead end
  // `manifest-completeness.test.ts` exists to prevent, and this
  // verb declared none of the thirteen it already parsed.
  {
    parent: "brain",
    position: 66,
    node: command("import-session", "Replay registered agent sessions", [
      flag("vault", "string"),
      flag("format", "string"),
      flag("since", "string"),
      flag("dry-run", "boolean"),
      flag("agent", "string"),
      flag("recall", "boolean"),
      flag("recall-session-id", "string"),
      flag("recall-summary-group-size", "string"),
      flag("ingest-scope", "string"),
      flag("filter-role", "string-array"),
      flag("filter-text", "string"),
      flag("preserve-event-time", "boolean"),
      flag("discover", "boolean"),
      flag("status", "boolean"),
      flag("all", "boolean"),
      flag("propose-backlog", "boolean"),
      flag("progress", "boolean"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain",
    position: 96,
    node: command("session-hook", "Capture runtime lifecycle hook payloads"),
  },
  {
    parent: "brain",
    position: 97,
    node: command("import-claude-memory", "Import Claude memory feedback"),
  },
  {
    parent: "brain",
    position: 113,
    node: command(
      "authored-at-backfill",
      "Backfill authored_at on session-imported signals (dry-run by default)",
    ),
  },
  {
    parent: "brain",
    position: 116,
    node: command("session-summary", "Session-scoped structured digest: write, get, list"),
  },
  {
    parent: "brain",
    position: 154,
    node: command(
      "session-grep",
      "Search imported session recall turns and summaries; --operation coverage selects whole-thread coverage",
      [flag("operation", "string"), flag("char-budget", "string"), flag("entity-key", "string")],
    ),
  },
  {
    parent: "brain",
    position: 155,
    node: command("session-describe", "Describe an imported session recall DAG", [
      flag("topics", "boolean"),
    ]),
  },
  {
    parent: "brain",
    position: 156,
    node: command("session-expand", "Expand a session recall node to its source turns"),
  },
  {
    parent: "",
    position: 28,
    node: command(
      "discipline",
      "Daily logging discipline verbs",
      [],
      [command("report", "Render discipline report")],
    ),
  },
];
