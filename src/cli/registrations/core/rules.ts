/** Commands registered by the planned module `core/rules`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 1,
    node: command("feedback", "Record a taste signal", [
      flag("vault", "string"),
      flag("topic", "string"),
      flag("signal", "string"),
      flag("principle", "string"),
      flag("scope", "string"),
      flag("source", "string-array"),
      flag("agent", "string"),
      flag("raw", "string"),
      flag("raw-file", "string"),
      flag("force-confirmed", "boolean"),
      flag("date", "string"),
      flag("slug", "string"),
      flag("expires", "string"),
      flag("about", "string"),
      flag("facet", "string"),
      flag("project", "string"),
    ]),
  },
  { parent: "brain", position: 3, node: command("apply-evidence", "Record preference evidence") },
  {
    parent: "brain",
    position: 6,
    node: command("intent-review", "Review signal clusters before dream"),
  },
  {
    parent: "brain",
    position: 7,
    node: command("retention", "Review retired preference retention"),
  },
  { parent: "brain", position: 13, node: command("reject", "Retire a preference") },
  { parent: "brain", position: 14, node: command("merge", "Merge duplicate preferences") },
  { parent: "brain", position: 53, node: command("audit", "Render mutation audit trail") },
  // no-dead-ends, task 6: the fifty-five brain cases the manifest
  // never modelled, so neither shell completions nor `o2b help
  // --json` could name them. Listed in dispatcher order; the
  // ratchet in `tests/cli/manifest-completeness.test.ts` reads the
  // dispatcher, so a fifty-sixth cannot land unlisted.
  {
    parent: "brain",
    position: 98,
    node: command(
      "lifecycle",
      "Tombstone or supersede a memory, resolve chain tips, list curator slices",
    ),
  },
  {
    parent: "brain",
    position: 99,
    node: command("expire", "Set, change or clear a signal's or preference's expiration date", [
      flag("vault", "string"),
      flag("expires", "string"),
      flag("agent", "string"),
    ]),
  },
  {
    parent: "brain",
    position: 100,
    node: command(
      "rules",
      "Whom the confirmed rules are about: list the unclassified ones, or classify rules as the owner",
      [flag("config", "string"), flag("agent", "string"), flag("json", "boolean")],
      [
        command("unclassified", "List the confirmed rules no subject classifies yet", [
          flag("limit", "string"),
          flag("after", "string"),
        ]),
        command(
          "classify",
          "Set whom rules are about (person, project, environment), as the owner",
          [flag("about", "string"), flag("facet", "string"), flag("project", "string")],
        ),
        command(
          "check",
          "Hold back from About me the person rules that name a project or hold machine text",
          [flag("dry-run", "boolean")],
        ),
        command(
          "restore",
          "List the rules the pass retired before a use of them had arrived; --apply brings them back, as the owner",
          [flag("apply", "boolean"), flag("expect-hash", "string")],
        ),
      ],
    ),
  },
  {
    parent: "brain",
    position: 108,
    node: command(
      "standing-rules",
      "The operator's standing rules, vault-wide or scoped: show, set, clear",
      [
        flag("vault", "string"),
        flag("project", "string"),
        flag("harness", "string"),
        flag("host", "string"),
        flag("file", "string"),
        flag("stdin", "boolean"),
        flag("json", "boolean"),
      ],
      [
        command("show", "Print the rules as stored"),
        command("set", "Replace the rules with a file's text (--file or --stdin)"),
        command("clear", "Remove the rules"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 121,
    node: command(
      "extract-signals",
      "Mine taste signals from an imported session's user turns (two-phase, needs-LLM)",
      [
        flag("vault", "string"),
        flag("agent", "string"),
        flag("payload", "string"),
        flag("payload-file", "string"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 148,
    node: command("signal", "Fact signal lifecycle: retire a signal with a reason"),
  },
  // t_1e952e43: operator-approved lesson promotion into agent rules
  // files. Operator-only; no MCP tool exposes these subcommands.
  {
    parent: "brain",
    position: 169,
    node: command(
      "lessons",
      "Operator-approved lesson promotion: candidates | approve <pref-id> | deny <pref-id> | refresh-blocks",
      [flag("vault", "string"), flag("target", "string-array")],
      [
        command("candidates", "List promotable lessons and blocked ones with reasons", [
          flag("vault", "string"),
        ]),
        command("approve", "Approve a lesson and write it into the named agent rules files", [
          flag("target", "string-array"),
          flag("apply", "boolean"),
          flag("yes", "boolean"),
          flag("force", "boolean"),
          flag("vault", "string"),
        ]),
        command("deny", "Record a denial; the lesson is suppressed from promotion", [
          flag("apply", "boolean"),
          flag("yes", "boolean"),
          flag("vault", "string"),
        ]),
        command(
          "refresh-blocks",
          "Re-render managed lessons blocks (dry run by default; never creates a block)",
          [
            flag("apply", "boolean"),
            flag("yes", "boolean"),
            flag("force", "boolean"),
            flag("vault", "string"),
          ],
        ),
      ],
    ),
  },
];
