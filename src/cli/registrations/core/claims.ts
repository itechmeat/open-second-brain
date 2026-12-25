/** Commands registered by the planned module `core/claims`. */

import { command, flag, runnable } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 40,
    node: command("truth", "Claim ledger: slots, conflicts, aggregate, collisions"),
  },
  {
    parent: "brain",
    position: 41,
    node: command("facts", "Decompose text into atomic assertions"),
  },
  { parent: "brain", position: 42, node: command("dead-end", "Record or list failed approaches") },
  {
    parent: "brain",
    position: 44,
    node: command("label", "Assign, remove, show or suggest controlled-vocabulary labels"),
  },
  {
    parent: "brain",
    position: 45,
    node: command("attr", "Assign, remove, or show typed-page attribute fields"),
  },
  {
    parent: "brain",
    position: 58,
    node: runnable(
      "schema",
      "Inspect Brain schema vocabulary",
      [flag("vault", "string")],
      [
        command("report", "Inspect Brain schema vocabulary", [flag("vault", "string")]),
        command("stats", "Summarise Brain schema vocabulary", [flag("vault", "string")]),
        command("lint", "Lint Brain schema vocabulary", [flag("vault", "string")]),
        command("graph", "Render Brain schema graph", [flag("vault", "string")]),
        command("explain", "Explain a Brain schema token", [flag("vault", "string")]),
        command("orphans", "Review unused Brain schema declarations", [flag("vault", "string")]),
        command("apply", "Apply audited Brain schema mutations", [
          flag("vault", "string"),
          flag("mutation", "string-array"),
          flag("actor", "string"),
          flag("reason", "string"),
        ]),
        command("sync", "Brain schema sync (not implemented; refuses)", [
          flag("vault", "string"),
          flag("dry-run", "boolean"),
          flag("batch-size", "string"),
        ]),
      ],
    ),
  },
  {
    parent: "brain",
    position: 95,
    node: command(
      "entity",
      "Canonical entity registry: set, get, list, relate, archive, distinct, prune, lexicon, merge",
    ),
  },
  {
    parent: "brain",
    position: 104,
    node: command(
      "claims",
      "Claim-graph query: current truth, truth at an instant, replaced-by, contested-by",
    ),
  },
  {
    parent: "brain",
    position: 106,
    node: command(
      "tension",
      "Detect and triage persisted contradictions: detect, list, show, confirm, dismiss, resolve, verify",
    ),
  },
  {
    parent: "brain",
    position: 120,
    node: command(
      "design-note",
      "One-shot design note grounded in tension, decision, and truth records",
      [
        flag("vault", "string"),
        flag("agent", "string"),
        flag("payload", "string"),
        flag("payload-file", "string"),
      ],
    ),
  },
];
