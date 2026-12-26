/** Commands registered by the planned module `core/install`. */

import { command, flag, runnable } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "",
    position: 1,
    node: command("init", "Initialize a vault profile", [
      flag("vault", "string"),
      flag("name", "string"),
      flag("agent-name", "string"),
      flag("timezone", "string"),
      flag("force", "boolean"),
      flag("interactive", "boolean"),
    ]),
  },
  {
    parent: "",
    position: 2,
    node: command(
      "setup",
      "Configure the brain, connect an agent host, and verify the connection",
      [
        flag("target", "string"),
        flag("vault", "string"),
        flag("no-vault", "boolean"),
        flag("agent-name", "string"),
        flag("timezone", "string"),
        flag("config", "string"),
        flag("apply", "boolean"),
        flag("yes", "boolean"),
        flag("read-only", "boolean"),
        flag("allow-writes", "boolean"),
        flag("json", "boolean"),
      ],
    ),
  },
  {
    parent: "",
    position: 3,
    node: runnable(
      "doctor",
      "Run health checks on vault, config, and plugins",
      [
        flag("vault", "string"),
        flag("config", "string"),
        flag("repo", "string"),
        flag("readiness", "boolean"),
        flag("json", "boolean"),
      ],
      [
        command(
          "selftest",
          "Init, index, write, search and concurrent writes on a throwaway vault and search store",
        ),
      ],
    ),
  },
  {
    parent: "",
    position: 4,
    node: command("onboarding", "Show the guided first-run setup checklist", [
      flag("vault", "string"),
      flag("config", "string"),
    ]),
  },
  {
    parent: "",
    position: 11,
    node: command("install-cli", "Create symlinks for o2b and vault-log"),
  },
  // The whole flag set, not only the two the friction mode added:
  // `tests/cli/help-surface-parity.test.ts` renders the human help from
  // this list, so declaring one flag on a verb that parses twelve would
  // advertise a surface narrower than the verb's own argument parser.
  {
    parent: "",
    position: 12,
    node: command("install", "Multi-runtime install orchestrator", [
      flag("target", "string"),
      flag("apply", "boolean"),
      flag("check", "boolean"),
      // The consent flag the apply lane takes (t_b6bcd984): without it a
      // --json/non-TTY apply refuses, so help and completions must offer
      // the remedy.
      flag("yes", "boolean"),
      flag("read-only", "boolean"),
      flag("allow-writes", "boolean"),
      // Declaring `json` here (the refusal above names it) stops
      // addInheritedFlagsToCommand appending the inherited stand-in, so
      // the verb models the flag its own parser takes.
      flag("json", "boolean"),
      flag("friction", "boolean"),
      flag("base", "string"),
      flag("compare", "string"),
      flag("dry-run", "boolean"),
      flag("force", "boolean"),
      flag("out", "string"),
      flag("format", "string"),
      flag("vault", "string"),
      flag("config", "string"),
    ]),
  },
  // The whole parseFlags schema, for the reason the `o2b install`
  // entry above gives: the human help renders from this list, so an
  // unmodelled flag is a flag neither help nor completions can offer.
  {
    parent: "",
    position: 14,
    node: command(
      "bootstrap",
      "One-command harness provisioning: idempotent MCP registration, a named per-agent MCP token shown exactly once, and a bootstrap receipt; --rotate re-mints",
      [
        flag("target", "string"),
        flag("agent", "string"),
        flag("token", "boolean"),
        flag("rotate", "boolean"),
        flag("check", "boolean"),
        flag("force", "boolean"),
        flag("vault", "string"),
        flag("config", "string"),
      ],
    ),
  },
  {
    parent: "",
    position: 15,
    node: command("uninstall", "Print or apply an uninstall plan", [
      flag("config", "string"),
      flag("apply-local", "boolean"),
      flag("remove-cli", "boolean"),
      flag("target", "string"),
    ]),
  },
  { parent: "brain", position: 0, node: command("init", "Bootstrap Brain skeleton") },
];
