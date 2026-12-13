/** Commands registered by the planned module `core/brain/link-graph`. */

import { command, flag } from "../../compose.ts";
import type { CliRegistration } from "../../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  { parent: "brain", position: 61, node: command("backlinks", "List inbound Brain references") },
  {
    parent: "brain",
    position: 75,
    node: command("links", "Normalize wikilink path format across Brain notes"),
  },
  {
    parent: "brain",
    position: 76,
    node: command("bridges", "Propose, accept, or dismiss embedding-near bridge links"),
  },
  {
    parent: "brain",
    position: 77,
    node: command("clusters", "Detect link-graph communities and materialize cluster notes"),
  },
  {
    parent: "brain",
    position: 78,
    node: command(
      "co-occurrence",
      "Suggest edges between entities co-referenced from the same notes",
    ),
  },
  {
    parent: "brain",
    position: 79,
    node: command(
      "hallways",
      "Session-mined association pass over the mention ledger: mine, show, promote, dismiss",
    ),
  },
  {
    parent: "brain",
    position: 152,
    node: command(
      "repair-lane",
      "Propose memory-graph edges (dry-run by default); --apply is holdout-gated",
      [
        flag("vault", "string"),
        flag("apply", "boolean"),
        flag("confirm", "string"),
        flag("include-inferred", "boolean"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 153,
    node: command(
      "orphan-repair",
      "Detach dangling session references from observations (dry-run by default)",
      [flag("vault", "string"), flag("apply", "boolean"), flag("confirm", "string")],
    ),
  },
  {
    parent: "brain",
    position: 161,
    node: command(
      "unlinked",
      "Raw-text mentions of an artifact's title or aliases outside wikilinks",
    ),
  },
  {
    parent: "brain",
    position: 162,
    node: command(
      "synthesise",
      "Concept cluster: a target plus its depth-1 linkers, optionally mentions",
    ),
  },
  {
    parent: "brain",
    position: 163,
    node: command("moc-audit", "Per-MOC coverage audit: well-covered, fragile, candidate-missing"),
  },
];
