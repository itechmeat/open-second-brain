/** Commands registered by the planned module `core/board`. */

import { command, runnable } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 141,
    node: runnable(
      "board",
      "This machine's private task board: show, why, export, and manage its cards",
      [],
    ),
  },
  {
    parent: "brain board",
    position: 0,
    node: command("show", "Show the board, a level or a slice (the default)"),
  },
  {
    parent: "brain board",
    position: 2,
    node: command("why", "Why an item is on the board: its project, evidence and history"),
  },
  {
    parent: "brain board",
    position: 3,
    node: command("export", "Export a level and slice as text, JSON or CSV, to stdout or --out"),
  },
  {
    parent: "brain board",
    position: 4,
    node: command("check", "List the open cards of a session's task before saying all done"),
  },
  {
    parent: "brain board",
    position: 5,
    node: command("capture", "Capture one item: To do, Waiting or Inbox by its kind"),
  },
  {
    parent: "brain board",
    position: 6,
    node: command("add", "Add one To do card of your own, titled by its argument"),
  },
  {
    parent: "brain board",
    position: 7,
    node: command("accept", "Accept an Inbox card into To do"),
  },
  { parent: "brain board", position: 8, node: command("dismiss", "Dismiss a card") },
  {
    parent: "brain board",
    position: 9,
    node: command("move", "Move an item to To do, Doing or Waiting"),
  },
  {
    parent: "brain board",
    position: 10,
    node: command("close", "Close an item: done, cancelled, dismissed, superseded or merged"),
  },
  {
    parent: "brain board",
    position: 11,
    node: command("reopen", "Reopen a closed or deferred card"),
  },
  {
    parent: "brain board",
    position: 12,
    node: command("defer", "Defer a card until a date or a condition"),
  },
  {
    parent: "brain board",
    position: 13,
    node: command("edit", "Edit a card's title, due date, topic, parent or project"),
  },
  { parent: "brain board", position: 14, node: command("merge", "Merge a card into another") },
  { parent: "brain board", position: 15, node: command("claim", "Claim an item as yours") },
  {
    parent: "brain board",
    position: 16,
    node: command("release", "Release your claim on an item"),
  },
  {
    parent: "brain board",
    position: 17,
    node: command("note", "Note progress and what is left on a card"),
  },
  {
    parent: "brain board",
    position: 18,
    node: command("ack", "Acknowledge a card's open question"),
  },
  { parent: "brain board", position: 19, node: command("undo", "Undo a card's latest change") },
];
