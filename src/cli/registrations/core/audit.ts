/** Commands registered by the planned module `core/audit`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  { parent: "brain", position: 10, node: command("agent-query", "Read source-agent provenance") },
  { parent: "brain", position: 11, node: command("agent-diff", "Compare source-agent coverage") },
  {
    parent: "brain",
    position: 19,
    node: command(
      "attest",
      "Ed25519-signed store attestations: keygen, sign, list, verify",
      [flag("vault", "string"), flag("json", "boolean"), flag("passphrase-from-env", "string")],
      [
        command("keygen", "Generate the operator's Ed25519 attestation keypair", []),
        command("sign", "Seal, sign and write one store attestation", []),
        command("list", "Every attestation, newest first", []),
        command("verify", "Re-measure the store against the newest attestation", []),
      ],
    ),
  },
  {
    parent: "brain",
    position: 49,
    node: command(
      "receipts",
      "Receipt compaction surfaces: scan the continuity and metrics ledgers, fold expired records on compact",
      [
        flag("vault", "string"),
        flag("agent", "string"),
        flag("shard", "string-array"),
        flag("older-than-days", "string"),
        flag("apply", "boolean"),
        flag("expect", "string"),
        flag("strict", "boolean"),
        flag("json", "boolean"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 54,
    node: command(
      "generation-reports",
      "Record/list/summarize opt-in inbound LLM generation traces",
      [],
      [
        command("record", "Record one gated inbound generation report"),
        command("list", "List generation report records"),
        command("summary", "Summarize generation usage with memory linkage"),
        command("show", "Show one generation report record"),
      ],
    ),
  },
  {
    parent: "brain",
    position: 85,
    node: command("continuity", "Export continuity records as ATOF/ATIF trajectories"),
  },
  {
    parent: "brain",
    position: 117,
    node: command(
      "idea-lineage",
      "Trace how a derived artifact was reached: observation, synthesis, conclusion",
    ),
  },
  {
    parent: "brain",
    position: 127,
    node: command(
      "token-footprint",
      "Report per-category vault token size against a warn threshold",
    ),
  },
  {
    parent: "brain",
    position: 129,
    node: command(
      "context-receipts",
      "List, show, or re-hash-verify prompt context receipt records",
    ),
  },
  {
    parent: "brain",
    position: 130,
    node: command(
      "event-trace",
      "Join logged events to the continuity records sharing their correlation ids",
    ),
  },
];
