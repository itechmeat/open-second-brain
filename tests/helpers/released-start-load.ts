/**
 * The guard against the sum: how many `src/` files each hook entry and each
 * often-used command resolved in release 2.6.4, and the ones that stay
 * above that figure, each with its reason. A pin of its own holds one
 * entry against its last measured figure; these figures never move, so many
 * small rises of the pins cannot add up unseen.
 *
 * The figures were measured with the tracer of `./route-load-trace.ts`
 * over the fixture of `./rules-output-fixture.ts`, run against the source
 * of that release. They are history: a figure is never edited. An entry
 * that rises above its figure is repaired, or carries `above` with the file
 * that brings the difference; an entry that falls to its figure loses
 * `above`, and the guard fails until it does.
 */

/** Why an entry loads more than in release 2.6.4. */
export interface AboveReleased {
  /** The file the additional files come through: the entry's trace holds it. */
  readonly through: string;
  readonly reason: string;
}

export interface ReleasedLoad {
  /** The `src/` files the entry resolved in release 2.6.4. */
  readonly released: number;
  readonly above?: AboveReleased;
}

/**
 * The common reason: the configuration reads the platform folders and the
 * text rules through the doors of the kernel, and each of these doors is
 * one file that re-exports its whole unit (69 files for paths, text and fs
 * together, 31 more for the store engine). It ends with an entry of the
 * kernel that carries the few operations a flag read needs.
 */
const KERNEL_DOORS: AboveReleased = {
  through: "src/core/paths/index.ts",
  reason: "the configuration loads the paths, text and fs doors whole",
};

const FS_DOOR: AboveReleased = {
  through: "src/core/fs/index.ts",
  reason: "the store constants take the vault layout through the fs door, which loads whole",
};

/** The hook entries by the label of `tests/hooks/hook-load-pins.test.ts`. */
export const RELEASED_HOOK_LOADS: Readonly<Record<string, ReleasedLoad>> = {
  "session-capture": { released: 900 },
  "session-capture (marked prompt)": { released: 900 },
  "session-capture (replayed feedback call)": { released: 900 },
  "session-capture (handoff note)": { released: 900 },
  "recall-inject": { released: 493 },
  "nav-inject": { released: 486 },
  "neighbour-updates": { released: 497 },
  "counterparty-brief": { released: 173 },
  "pulse-reply": { released: 470, above: KERNEL_DOORS },
  "reground-deliver": { released: 69, above: KERNEL_DOORS },
  "post-write-reminder": { released: 13, above: FS_DOOR },
  "subagent-inject": { released: 872 },
  "subagent-inject (sub-agent delivery)": { released: 872 },
  "pretool-orient": { released: 136 },
  "pretool-host-backup": { released: 6 },
  "pulse-gate": { released: 7, above: FS_DOOR },
  "active-inject": { released: 1004 },
  "gap-agenda": { released: 161 },
  "backlog-nudge": { released: 108 },
  "log-catchup": { released: 167, above: KERNEL_DOORS },
  "view-render": { released: 430, above: KERNEL_DOORS },
  "stop-log-guardrail": { released: 457, above: KERNEL_DOORS },
  "answer-quote-check": { released: 858 },
  "hygiene-digest": { released: 70, above: KERNEL_DOORS },
  "stop-advisory-deliver": { released: 29, above: KERNEL_DOORS },
  "pulse-session-end": { released: 462, above: KERNEL_DOORS },
  "gap-promote": { released: 490 },
};

export interface CommandLoad extends ReleasedLoad {
  readonly args: ReadonlyArray<string>;
  /** The exit code on the fixture, 0 when absent. */
  readonly exitCode?: number;
  /** The exit code on Windows when a POSIX-only check decides the POSIX one. */
  readonly windowsExitCode?: number;
  /** The measured figure of an entry with `above`; it is only lowered. */
  readonly pin?: number;
}

const REGISTRATIONS: AboveReleased = {
  through: "src/cli/registrations/owners.ts",
  reason: "the help is composed from one registration file per module",
};

/** The commands that answer from little: the entry's own and the small reads. */
export const RELEASED_LIGHT_COMMANDS: ReadonlyArray<CommandLoad> = [
  { args: ["--version"], released: 15 },
  { args: ["version"], released: 15 },
  { args: ["--help"], released: 15, pin: 47, above: REGISTRATIONS },
  // The fixture config is group-readable; the permission check runs on POSIX only.
  {
    args: ["doctor"],
    exitCode: 1,
    windowsExitCode: 0,
    released: 149,
    pin: 244,
    above: KERNEL_DOORS,
  },
  { args: ["vault", "--help"], released: 896 },
  { args: ["topic", "list"], released: 378 },
  { args: ["brain", "--help"], released: 279, pin: 292, above: KERNEL_DOORS },
  { args: ["brain", "settings", "list"], released: 290, pin: 343, above: KERNEL_DOORS },
  {
    args: ["brain", "query", "--preference", "pref-concise-notes"],
    released: 341,
    pin: 356,
    above: KERNEL_DOORS,
  },
  { args: ["brain", "note", "A milestone."], released: 401 },
  { args: ["brain", "pulse", "list"], released: 399, pin: 454, above: KERNEL_DOORS },
  { args: ["brain", "board", "show"], released: 371, pin: 471, above: KERNEL_DOORS },
  { args: ["brain", "today"], released: 345, pin: 434, above: KERNEL_DOORS },
  { args: ["brain", "digest"], released: 468, pin: 528, above: KERNEL_DOORS },
];

/** The commands that load a large part of the core. */
export const RELEASED_WIDE_COMMANDS: ReadonlyArray<CommandLoad> = [
  { args: ["status"], released: 884 },
  { args: ["search", "status"], released: 950 },
  { args: ["search", "notes"], released: 995 },
  { args: ["brain", "status"], released: 1042 },
  { args: ["brain", "doctor"], released: 912, pin: 972, above: KERNEL_DOORS },
  { args: ["brain", "hygiene", "scan"], released: 936 },
  { args: ["brain", "context-pack", "--query", "notes", "--max-tokens", "2000"], released: 924 },
  { args: ["tool-call", "brain_context"], released: 1484 },
  { args: ["mcp", "--probe", "--json"], released: 1469 },
];
