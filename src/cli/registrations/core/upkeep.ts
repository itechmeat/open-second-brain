/** Commands registered by the planned module `core/upkeep`. */

import { command, flag, runnable } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 33,
    node: command("hygiene", "Hygiene pipeline: scan findings, apply remediation plan"),
  },
  {
    parent: "brain",
    position: 34,
    node: command("refresh", "Targeted recompile of stale derived pages"),
  },
  { parent: "brain", position: 36, node: command("watchdog", "Probe Brain recovery status") },
  {
    parent: "brain",
    position: 48,
    node: command(
      "maintenance",
      "Quiet-window, lease-guarded heavy maintenance lane",
      [],
      [
        // The whole `run` schema: the lane is the cron entry point, and
        // `--cron-template` is the only way to reach its recipe, so a
        // flag missing here would be missing from help and completions.
        command(
          "run",
          "Run the lane tasks behind its gates, or print a cron or systemd recipe with --cron-template (writes nothing)",
          [
            flag("vault", "string"),
            flag("force", "boolean"),
            flag("retry", "string-array"),
            flag("window", "string"),
            flag("tz", "string"),
            flag("busy-minutes", "string"),
            flag("busy-threshold", "string"),
            flag("agent", "string"),
            flag("progress", "boolean"),
            flag("json", "boolean"),
            flag("force-cost", "boolean"),
            flag("cron-template", "boolean"),
            flag("interval", "string"),
            flag("format", "string"),
          ],
        ),
        command("status", "Render the lane lease holder and recent journal", [
          flag("vault", "string"),
          flag("limit", "string"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
  {
    parent: "brain",
    position: 50,
    node: command(
      "storage",
      "Render the vault storage report: usage per surface and the forecast tier against the cap",
      [flag("vault", "string"), flag("json", "boolean")],
    ),
  },
  {
    parent: "brain",
    position: 62,
    node: command("semantics-backfill", "Preview Brain semantics backfill"),
  },
  {
    parent: "brain",
    position: 109,
    node: command(
      "health-baseline",
      "Acknowledge-before watermark for health advisories: set, get, clear",
    ),
  },
  {
    parent: "brain",
    position: 110,
    node: command(
      "vitals",
      "Governance scorecard: domain diversity, connectivity, orphans, gap pressure",
    ),
  },
  {
    parent: "brain",
    position: 122,
    node: runnable(
      "dead-letters",
      "Dead extraction writes: list with each row's recovery exit, show, recover (dry-run; --apply --yes to write)",
      [],
      [
        command("list", "Every dead letter with its classification and recovery command", [
          flag("vault", "string"),
          flag("json", "boolean"),
        ]),
        command("show", "One dead letter in full detail", [
          flag("vault", "string"),
          flag("json", "boolean"),
        ]),
        command("recover", "Re-run a letter's frozen payload at current vault state", [
          flag("vault", "string"),
          flag("agent", "string"),
          flag("dry-run", "boolean"),
          flag("apply", "boolean"),
          flag("yes", "boolean"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
  {
    parent: "brain",
    position: 126,
    node: command("page-dedup", "Detect, and optionally merge, near-duplicate vault pages"),
  },
  {
    parent: "brain",
    position: 157,
    node: command(
      "lint",
      "Self-healing structural checks; --consolidate --apply writes the fixes",
      [
        flag("vault", "string"),
        flag("consolidate", "boolean"),
        flag("apply", "boolean"),
        flag("yes", "boolean"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 158,
    node: command(
      "validate",
      "Standalone validation gate over --paths or git-dirty notes; errors exit 1, --strict warnings exit 2",
      [
        flag("paths", "string-array"),
        flag("dirty", "boolean"),
        flag("strict", "boolean"),
        flag("vault", "string"),
        flag("json", "boolean"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 159,
    node: command(
      "actions",
      "Ranked maintenance action list over dedup, lint, and footprint findings",
    ),
  },
];
