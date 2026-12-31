/** Commands registered by the planned module `core/delivery`. */

import { command, flag } from "../compose.ts";
import type { CliRegistration } from "../compose.ts";

export const COMMAND_REGISTRATIONS: ReadonlyArray<CliRegistration> = [
  { parent: "brain", position: 5, node: command("digest", "Render recent Brain transitions") },
  { parent: "brain", position: 8, node: command("monthly", "Render month-level Brain synthesis") },
  { parent: "brain", position: 20, node: command("pin", "Pin a preference") },
  { parent: "brain", position: 21, node: command("unpin", "Unpin a preference") },
  {
    parent: "brain",
    position: 32,
    node: command("status", "Unified operator status snapshot with next-command hints", [
      flag("vault", "string"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain",
    position: 35,
    node: command("anticipate", "Inspect or refresh the anticipatory context cache"),
  },
  {
    parent: "brain",
    position: 43,
    node: command("foresight", "Render forward-looking projection"),
  },
  { parent: "brain", position: 55, node: command("morning-brief", "Render session-start summary") },
  {
    parent: "brain",
    position: 65,
    node: command("scan-citations", "Promote inline [Source: ...] citations to dated events", [
      flag("vault", "string"),
      flag("dry-run", "boolean"),
      flag("strict", "boolean"),
      flag("path", "string-array"),
      flag("exclude", "string-array"),
      flag("agent", "string"),
      flag("json", "boolean"),
    ]),
  },
  {
    parent: "brain",
    position: 67,
    node: command("handoff", "Write an operator-readable session handoff note"),
  },
  {
    parent: "brain",
    position: 83,
    node: command("profile", "Materialize the compact Brain/profile.md digest"),
  },
  {
    parent: "brain",
    position: 93,
    node: command(
      "deep-synthesis",
      "Topic dossier: agreements, contradictions, stale claims, gaps",
    ),
  },
  {
    parent: "brain",
    position: 119,
    node: command(
      "diarize",
      "Subject profile: document set, stated-versus-evidenced gap, needs-LLM skeleton",
    ),
  },
  {
    parent: "brain",
    position: 128,
    node: command("context-pack", "Return a tier-then-recency vault slice under a token budget"),
  },
  {
    parent: "brain",
    position: 131,
    node: command("context-presets", "Show, suggest, or diff read-only context budget presets"),
  },
  {
    parent: "brain",
    position: 132,
    node: command(
      "pre-compact-extract",
      "Extract typed continuity records from bounded session text",
    ),
  },
  {
    parent: "brain",
    position: 133,
    node: command(
      "post-compact-audit",
      "Audit pinned-anchor survival after a compaction and re-assert drifted anchors",
    ),
  },
  {
    parent: "brain",
    position: 140,
    node: command("attention-flows", "Declarative attention recipes over open loops and learnings"),
  },
  {
    parent: "brain",
    position: 145,
    node: command("today", "Today dashboard: due obligations, open loops, recent activity, totals"),
  },
  {
    parent: "brain",
    position: 160,
    node: command("summary", "Operator dashboard: trust verdict, doctor and dream counts, actions"),
  },
  {
    parent: "brain",
    position: 164,
    node: command(
      "timeline",
      "Chronological event list filtered by preference, topic, kind, or date",
    ),
  },
  {
    parent: "brain",
    position: 165,
    node: command(
      "evolution",
      "Per-preference or per-topic story: status transitions, evidence, retire",
    ),
  },
  {
    parent: "brain",
    position: 166,
    node: command(
      "stale",
      "Stale preferences, signals, and log files against configured thresholds",
    ),
  },
  {
    parent: "brain",
    position: 167,
    node: command("daily", "Daily brief: events by kind, status transitions, vault delta"),
  },
  {
    parent: "brain",
    position: 168,
    node: command(
      "weekly",
      "Seven-day synthesis: transitions, retired, contradictions, vault delta",
    ),
  },
  {
    parent: "brain",
    position: 171,
    node: command(
      "pinned-note",
      "Show the pinned note of this project, or the shared one of an earlier version",
      [],
      [
        command("show", "Print the note; --shared prints the one of an earlier version", [
          flag("shared", "boolean"),
          flag("vault", "string"),
          flag("json", "boolean"),
        ]),
      ],
    ),
  },
];
