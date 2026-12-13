/** Commands registered by the planned module `core/brain/portability`. */

import { command, flag } from "../../compose.ts";
import type { CliRegistration } from "../../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 29,
    node: command("export", "Export active preferences or a session-transcript dataset", [
      flag("vault", "string"),
      flag("format", "string"),
      flag("transcripts", "string"),
      flag("runtime", "string"),
      flag("since", "string"),
      flag("until", "string"),
      flag("out", "string"),
      flag("force", "boolean"),
    ]),
  },
  { parent: "brain", position: 56, node: command("codec", "Compress or expand session prose") },
  { parent: "brain", position: 57, node: command("sources", "Show signal source dashboard") },
  { parent: "brain", position: 59, node: command("graph-export", "Export vault graph") },
  { parent: "brain", position: 60, node: command("graph-import", "Import vault graph stubs") },
  {
    parent: "brain",
    position: 69,
    node: command("project", "Link project directories to their owning vault"),
  },
  {
    parent: "brain",
    position: 70,
    node: command("source", "Manage read-only recall sources of the active vault"),
  },
  {
    parent: "brain",
    position: 111,
    node: command(
      "bank-export",
      "Serialise a whole-vault bank bundle: preferences, graph, pages, sources",
    ),
  },
  {
    parent: "brain",
    position: 112,
    node: command("bank-import", "Reconstruct the page graph and preferences from a bank bundle"),
  },
  {
    parent: "brain",
    position: 123,
    node: command("okf-export", "Write a portable Open Knowledge Format bundle"),
  },
  {
    parent: "brain",
    position: 124,
    node: command(
      "okf-import",
      "Import an Open Knowledge Format bundle (staged for review by default)",
    ),
  },
  {
    parent: "brain",
    position: 125,
    node: command(
      "knowledge-pack",
      "Export, preview, install, uninstall and list portable knowledge packs",
    ),
  },
  { parent: "vault", position: 2, node: command("profile", "Manage named vault profiles") },
];
