/** Commands registered by the planned module `core/topics`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "",
    position: 27,
    node: command(
      "topic",
      "Topics: list, show and change them by recording topic events",
      [],
      [
        command("list", "List topics, newest first", [
          flag("scope", "string"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("show", "Show one topic: its head, items and page", [
          flag("held", "boolean"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("review", "Proposed merges and quiet topics", [
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("create", "Create a topic", [
          flag("scope", "string"),
          flag("goal", "string"),
          flag("description", "string"),
          flag("private", "boolean"),
          flag("shared", "boolean"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("rename", "Rename a topic or change its description", [
          flag("title", "string"),
          flag("description", "string"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("status", "Change a topic's status", [
          flag("resolved", "string"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("goal", "Set or clear a topic's goal", [
          flag("clear", "boolean"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("assign", "Assign a record to a topic", [
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("unassign", "Take a record out of a topic", [
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("merge", "Merge a topic into another", [
          flag("into", "string"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("split", "Move items or records of a topic to another", [
          flag("into", "string"),
          flag("items", "string"),
          flag("records", "string"),
          flag("owner", "string"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("link", "Link two topics, or remove the link", [
          flag("to", "string"),
          flag("remove", "boolean"),
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command("archive", "Close a topic", [flag("config", "string"), flag("json", "boolean")]),
        command("undo", "Undo one topic record", [
          flag("config", "string"),
          flag("json", "boolean"),
        ]),
        command(
          "record",
          "Record a decision, question, log entry, milestone, resolution or completion",
          [
            flag("text", "string"),
            flag("class", "string"),
            flag("reason", "string"),
            flag("item", "string"),
            flag("question", "string"),
            flag("answer", "string"),
            flag("milestone", "string"),
            flag("evidence", "string"),
            flag("owner", "string"),
            flag("as-human", "boolean"),
            flag("config", "string"),
            flag("json", "boolean"),
          ],
        ),
      ],
    ),
  },
];
