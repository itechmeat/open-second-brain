/** Commands registered by the planned module `core/pages`. */

import { command, flag, runnable } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 30,
    node: command("explorer", "Open or export Brain graph explorer"),
  },
  {
    parent: "brain board",
    position: 1,
    node: command("open", "Show the board where it is best read: Obsidian, the HTML page or text"),
  },
  {
    parent: "brain pulse",
    position: 13,
    node: runnable(
      "watch",
      "The watch service in the foreground: keeps the board and its pages current (status)",
      [],
      [
        command("status", "Whether the watch service runs, its web page and last check", [
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
  {
    parent: "brain pulse",
    position: 14,
    node: command("open", "Open the live web page, starting the watch service when none runs"),
  },
];
