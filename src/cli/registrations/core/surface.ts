/** Commands registered by the planned module `core/surface`. */

import { command, flag, runnable } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 136,
    node: runnable(
      "skill-proposals",
      "Learn, list, review, and recover skill proposals, including drafts from mature pages and benchmark-gated rewrites",
      [flag("vault", "string"), flag("payload", "string"), flag("payload-file", "string")],
      [
        command("rewrite-plan", "Print a rewrite round's frozen receipt and dev envelopes", [
          flag("vault", "string"),
          flag("candidate-file", "string"),
          flag("skills-root", "string"),
          flag("json", "boolean"),
        ]),
        command("rewrite-score", "Score submitted rewrite rounds and gate the verdict", [
          flag("vault", "string"),
          flag("rounds-dir", "string"),
          flag("candidate-file", "string"),
          flag("skills-root", "string"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
  {
    parent: "brain",
    position: 137,
    node: command(
      "procedural-memory",
      "Reconcile or list the procedural memory index and its usage",
    ),
  },
  {
    parent: "brain",
    position: 138,
    node: command("procedural-graph", "Rebuild or show the procedural graph and hint projections"),
  },
];
