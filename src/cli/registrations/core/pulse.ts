/** Commands registered by the planned module `core/pulse`. */

import { command, flag, runnable } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 143,
    node: runnable(
      "pulse",
      "The pulse board: what the agents report to the owner and need from the owner (list, show, answer, done, withdraw, reopen, checkpoint, rename, name, order, adopt, move, trigger, watch, open)",
      [flag("json", "boolean")],
    ),
  },
  {
    parent: "brain pulse",
    position: 0,
    node: command("list", "Every group's work lines and items", [flag("json", "boolean")]),
  },
  {
    parent: "brain pulse",
    position: 1,
    node: command("show", "One item in full, archived or displaced included", [
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain pulse",
    position: 2,
    node: command("answer", "Answer an item as the owner", [
      flag("text-file", "string"),
      flag("item", "string"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain pulse",
    position: 3,
    node: command("done", "Close an item as done", [
      flag("note", "string"),
      flag("keep-until", "string"),
      flag("checkpoint", "string"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain pulse",
    position: 4,
    node: command("withdraw", "Close an item as withdrawn", [
      flag("note", "string"),
      flag("keep-until", "string"),
      flag("checkpoint", "string"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain pulse",
    position: 5,
    node: command("reopen", "Reopen a closed item with a reason", [
      flag("reason", "string"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain pulse",
    position: 6,
    node: command("checkpoint", "Declare a checkpoint label reached for a group", [
      flag("project", "string"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain pulse",
    position: 7,
    node: command("rename", "Give a project new letters for its tokens", [flag("json", "boolean")]),
  },
  {
    parent: "brain pulse",
    position: 8,
    node: command("order", "Set the order of the projects on every page of the board", [
      flag("clear", "boolean"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain pulse",
    position: 9,
    node: command("name", "Set or clear the display name a project is shown by", [
      flag("clear", "boolean"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain pulse",
    position: 10,
    node: command("adopt", "Place a group of an earlier version in a project or Outside projects", [
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain pulse",
    position: 11,
    node: command("move", "Move one item to another project or Outside projects", [
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain pulse",
    position: 12,
    node: command(
      "trigger",
      "This machine's change command after board changes (test, run)",
      [],
      [
        command("test", "Run the change command once with a sample change", [
          flag("json", "boolean"),
        ]),
        command("run", "The change command's dispatcher, started after board changes"),
      ],
    ),
  },
];
