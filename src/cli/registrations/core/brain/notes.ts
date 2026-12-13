/** Commands registered by the planned module `core/brain/notes`. */

import { command, flag, runnable } from "../../compose.ts";
import type { CliRegistration } from "../../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  { parent: "brain", position: 4, node: command("note", "Append a narrative milestone") },
  {
    parent: "brain",
    position: 12,
    node: runnable(
      "writes",
      "Recorded note writes: list (default), destinations, revert, prune-images",
      [
        flag("vault", "string"),
        flag("agent", "string"),
        flag("device", "string"),
        flag("path", "string"),
        flag("since", "string"),
        flag("until", "string"),
        flag("op", "string"),
        flag("apply", "string"),
        flag("json", "boolean"),
      ],
      [
        command("list", "Recorded note writes, newest first", [
          flag("vault", "string"),
          flag("agent", "string"),
          flag("device", "string"),
          flag("path", "string"),
          flag("since", "string"),
          flag("until", "string"),
          flag("op", "string"),
          flag("json", "boolean"),
        ]),
        command("destinations", "Fold the write ledger into one row per destination", [
          flag("vault", "string"),
          flag("agent", "string"),
          flag("device", "string"),
          flag("path", "string"),
          flag("since", "string"),
          flag("until", "string"),
          flag("limit", "string"),
          flag("json", "boolean"),
        ]),
        command("revert", "Plan, and with --apply run, a per-agent undo of note writes", [
          flag("vault", "string"),
          flag("agent", "string"),
          flag("device", "string"),
          flag("path", "string"),
          flag("since", "string"),
          flag("until", "string"),
          flag("apply", "string"),
          flag("json", "boolean"),
        ]),
        command("prune-images", "Remove before-images past a retention window", [
          flag("vault", "string"),
          flag("older-than-days", "string"),
          flag("dry-run", "boolean"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
  {
    parent: "brain",
    position: 46,
    node: command("tiers", "Check, restore, or accept identity-field drift"),
  },
  { parent: "brain", position: 64, node: command("scan-inline", "Capture inline @o2b markers") },
  {
    parent: "brain",
    position: 90,
    node: command(
      "session",
      "Agent write sessions: open, submit, approve, abandon, status, list, sweep",
    ),
  },
  {
    parent: "brain",
    position: 91,
    node: command("panel", "Multi-persona decision panel riding the write-session kernel"),
  },
  {
    parent: "brain",
    position: 102,
    node: command(
      "note-lifecycle",
      "Note FILES or whole FOLDERS: rename, move, archive or delete a file, move-folder or rename-folder a folder, rewriting inbound wikilinks",
      [
        flag("vault", "string"),
        flag("config", "string"),
        flag("apply", "boolean"),
        flag("confirm", "boolean"),
        flag("delete-linked", "boolean"),
        flag("expect", "string"),
        flag("strict", "boolean"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 103,
    node: command(
      "scaffold-stub",
      "Unresolved wikilink targets: list them from the index, or materialise a stub",
      [
        flag("vault", "string"),
        flag("config", "string"),
        flag("path", "string"),
        flag("source", "string-array"),
        flag("if-exists", "string"),
        flag("limit", "string"),
        flag("apply", "boolean"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 118,
    node: command("note-history", "Decompose a note's git history into episodic phases"),
  },
  {
    parent: "brain",
    position: 146,
    node: command("apply-markers", "Apply @o2b set frontmatter write-backs (report by default)"),
  },
  {
    parent: "brain",
    position: 147,
    node: command(
      "pending",
      "Review the write-approval queue: list, apply, reject",
      [],
      [
        command("list", "List the staged entries awaiting approval, all lanes", [
          flag("vault", "string"),
          flag("lane", "string"),
          flag("json", "boolean"),
        ]),
        command("apply", "Move one staged entry into its publish target unchanged", [
          flag("vault", "string"),
          flag("dry-run", "boolean"),
          flag("json", "boolean"),
        ]),
        command("reject", "Retire one staged entry with a recorded reason", [
          flag("vault", "string"),
          flag("reason", "string"),
          flag("dry-run", "boolean"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
];
