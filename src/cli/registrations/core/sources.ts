/** Commands registered by the planned module `core/sources`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  {
    parent: "brain",
    position: 71,
    node: command(
      "forget-source",
      "Find and delete entries derived from an exact source file, or from every file of a folder (dry-run by default)",
      [
        flag("vault", "string"),
        flag("confirm", "boolean"),
        flag("include-originals", "boolean"),
        flag("folder", "boolean"),
        flag("expect-hash", "string"),
        flag("expect", "string"),
        flag("strict", "boolean"),
        flag("json", "boolean"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 72,
    node: command(
      "batch-plan",
      "Plan a large-folder ingest into bounded parallel batches (skips unchanged sources)",
      [
        flag("vault", "string"),
        flag("max-bytes", "string"),
        flag("max-files", "string"),
        flag("reconcile", "boolean"),
        flag("json", "boolean"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 73,
    node: command(
      "pre-extract",
      "Extract deterministic code structure (classes/functions/imports/inheritance, Terraform blocks/references) from a source file as JSON seeds",
      [flag("json", "boolean")],
    ),
  },
  {
    parent: "brain",
    position: 74,
    node: command(
      "extract",
      "Preview what ingest derives from one source file (HTML title, text and parts; CSV or TSV table note), or why it derives nothing",
      [flag("json", "boolean")],
    ),
  },
  {
    parent: "brain",
    position: 115,
    node: command(
      "distill",
      "Condense a source into agent-supplied atomic claims with block provenance and checked quotes",
      [
        flag("vault", "string"),
        flag("agent", "string"),
        flag("claims", "string"),
        flag("claims-file", "string"),
        flag("strict-quotes", "boolean"),
        flag("excerpt-file", "string"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 149,
    node: command(
      "capture",
      "Stage one capture from the terminal: body, source, sender, guidance",
      [
        flag("vault", "string"),
        flag("source", "string"),
        flag("sender", "string"),
        flag("guidance", "string"),
        flag("agent", "string"),
        flag("at", "string"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 150,
    node: command("telegram-capture", "Inbound Telegram capture bot: long-poll run or catchup"),
  },
  {
    parent: "brain",
    position: 151,
    node: command("inbox-drain", "Classify and route staged captures (dry-run by default)"),
  },
];
