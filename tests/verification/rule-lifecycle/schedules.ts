/**
 * The named schedules of the rule lifecycle rows. Every schedule lists
 * one model step per line with its reader and, for a delivery, its record
 * choice; the exporter derives each trace from the row machine's own init
 * and step.
 */

export const RULE_ROWS = [
  "retireKeeps",
  "retiredStays",
  "ownerWins",
  "mergeOnce",
  "chainTip",
  "stateOnly",
  "strikeGate",
  "stateAsOne",
  "restoreMatches",
] as const;

export type RuleRow = (typeof RULE_ROWS)[number];

export const MAX_STEPS: Readonly<Record<RuleRow, number>> = {
  retireKeeps: 3,
  retiredStays: 3,
  ownerWins: 3,
  mergeOnce: 4,
  chainTip: 3,
  stateOnly: 3,
  strikeGate: 3,
  stateAsOne: 3,
  restoreMatches: 5,
};

export type ScheduledAct = "deliver";

export interface ScheduledStep {
  readonly act: ScheduledAct;
  readonly reader: number;
  readonly record: string;
}

export interface Schedule {
  readonly name: string;
  readonly row: RuleRow;
  readonly initial: string;
  readonly steps: ReadonlyArray<ScheduledStep>;
}

const DEFAULT_INITIAL: Readonly<Record<RuleRow, string>> = {
  retireKeeps: "single",
  retiredStays: "fresh",
  ownerWins: "base",
  mergeOnce: "fresh",
  chainTip: "d2",
  stateOnly: "base",
  strikeGate: "write-now",
  stateAsOne: "base",
  restoreMatches: "late-use",
};

const deliverTo = (record: string, reader = 1): ScheduledStep => ({
  act: "deliver",
  reader,
  record,
});

const schedule = (
  row: RuleRow,
  name: string,
  records: ReadonlyArray<string>,
  initial = DEFAULT_INITIAL[row],
): Schedule => ({
  name: `${row}-${name}`,
  row,
  initial,
  steps: records.map((record) => deliverTo(record)),
});

const mixed = (
  row: RuleRow,
  name: string,
  steps: ReadonlyArray<ScheduledStep>,
  initial = DEFAULT_INITIAL[row],
): Schedule => ({
  name: `${row}-${name}`,
  row,
  initial,
  steps,
});

export const SCHEDULES: ReadonlyArray<Schedule> = [
  schedule("retireKeeps", "left", ["retire-agent"]),
  schedule("retireKeeps", "right", ["forget"]),
  schedule("retireKeeps", "witness", ["retire-human"]),
  schedule("retiredStays", "merge-before", ["merge-local"]),
  schedule("retiredStays", "merge-after", ["retire-agent", "merge-local"]),
  schedule("retiredStays", "create-pass", ["retire-agent", "create"]),
  schedule("retiredStays", "create-owner", ["owner-reject", "create"]),
  schedule("retiredStays", "witness", ["merge-local"], "retired"),
  schedule("retiredStays", "limitC", ["retire-agent", "merge-stale"]),
  schedule("retiredStays", "merge-owner", ["owner-reject", "merge-stale"]),
  schedule("retiredStays", "merge-owner-before", ["merge-stale", "owner-reject"]),
  schedule("retiredStays", "restore", ["restore"], "retired"),
  schedule("retiredStays", "restore-owner", ["owner-reject", "restore"]),
  schedule("retiredStays", "restore-late-reject", ["retire-agent", "restore", "owner-reject"]),
  schedule("ownerWins", "status-left", ["owner-status", "pass-retire-agent"]),
  schedule("ownerWins", "status-right", ["pass-retire-agent", "owner-status"]),
  schedule("ownerWins", "words-left", ["owner-words", "agent-words"]),
  schedule("ownerWins", "words-right", ["agent-words", "owner-words"]),
  schedule("ownerWins", "subject-left", ["owner-subject", "agent-subject"]),
  schedule("ownerWins", "subject-right", ["agent-subject", "owner-subject"]),
  schedule("ownerWins", "without-reject", ["pass-retire-agent"]),
  schedule("ownerWins", "witness", ["owner-status", "pass-retire-model"]),
  schedule("ownerWins", "clock", ["owner-words", "owner-words-2"]),
  mixed("ownerWins", "create", [
    deliverTo("owner-status"),
    deliverTo("create"),
    deliverTo("pass-retire-agent"),
  ]),
  schedule("ownerWins", "create-new", ["pass-retire-agent", "create"]),
  schedule("ownerWins", "restore", ["owner-words", "pass-retire-agent", "restore"]),
  schedule("mergeOnce", "left", ["mergeA-shared", "mergeA-private", "mergeA-complete"]),
  schedule("mergeOnce", "right", ["mergeA-shared", "retryA"]),
  schedule("mergeOnce", "witness", ["mergeA-private", "retryA"]),
  schedule("mergeOnce", "limitA", ["mergeB", "mergeA-shared", "mergeA-private", "mergeA-complete"]),
  schedule("mergeOnce", "limitB", [
    "mergeA-shared",
    "mergeA-private",
    "mergeA-complete",
    "lateEvidence",
  ]),
  schedule("mergeOnce", "limitD", [
    "ownerStatus",
    "mergeA-shared",
    "mergeA-private",
    "mergeA-complete",
  ]),
  schedule("mergeOnce", "other-between", ["mergeA-shared", "mergeB", "retryA"]),
  schedule("mergeOnce", "crash", ["mergeA-shared"]),
  schedule("chainTip", "left", ["supersede-A-B", "rule-B"], "d2"),
  schedule("chainTip", "right", ["supersede-A-B"], "d2"),
  schedule("chainTip", "witness", ["supersede-A-B", "supersede-A-B-2"], "d2"),
  schedule("chainTip", "cycle", ["supersede-A-B", "supersede-B-A"], "d2"),
  schedule("chainTip", "depth-one", ["supersede-A-B"], "d1"),
  schedule("stateOnly", "left", ["remove", "state"]),
  schedule("stateOnly", "right", ["remove", "state", "source"]),
  schedule("stateOnly", "source-before", ["state", "source"]),
  schedule("stateOnly", "source-after", ["source", "state"]),
  schedule("stateOnly", "witness", ["state"], "already-removed"),
  schedule("stateOnly", "crash", ["state"]),
  schedule("strikeGate", "left", ["strike-a-30", "strike-a-30t", "feedback-plain"]),
  schedule("strikeGate", "right", ["strike-a-31", "strike-a-31t", "feedback-plain"]),
  schedule("strikeGate", "witness", ["strike-a-29", "strike-a-30t", "feedback-plain"]),
  schedule("strikeGate", "boundary-30-29", ["strike-a-30", "strike-a-29", "feedback-plain"]),
  schedule("strikeGate", "boundary-half", ["strike-a-29", "strike-a-half", "feedback-plain"]),
  schedule("strikeGate", "boundary-plus1", ["strike-a-30", "strike-a-plus1", "feedback-plain"]),
  schedule("strikeGate", "boundary-plus15", ["strike-a-30", "strike-a-plus15", "feedback-plain"]),
  schedule("strikeGate", "valid-quote", ["strike-a-30", "strike-a-30t", "feedback-valid"]),
  schedule("strikeGate", "fabricated-quote", [
    "strike-a-30",
    "strike-a-30t",
    "feedback-fabricated",
  ]),
  schedule("strikeGate", "classify", ["strike-a-30", "strike-a-30t", "classification-new"]),
  schedule("strikeGate", "classify-project", [
    "strike-a-30",
    "strike-a-30t",
    "classification-project",
  ]),
  schedule("strikeGate", "owner-holds", ["owner-class", "classification-new"]),
  schedule("strikeGate", "unchanged", ["strike-a-30", "strike-a-30t", "classification-same"]),
  schedule("strikeGate", "owner-write", ["strike-a-30", "strike-a-30t", "owner-write"]),
  schedule("strikeGate", "owner-class", ["strike-a-30", "strike-a-30t", "owner-class"]),
  schedule("strikeGate", "supplied-name", ["strike-a-30", "strike-a-30t", "feedback-supplied"]),
  schedule("strikeGate", "other-agent-strikes", ["strike-b-30", "strike-b-30t", "feedback-plain"]),
  schedule("strikeGate", "duplicate", ["strike-a-30", "strike-a-30", "feedback-plain"]),
  schedule(
    "strikeGate",
    "write-later",
    ["strike-a-30", "strike-a-30t", "feedback-plain"],
    "write-later",
  ),
  schedule("stateAsOne", "return", ["owner-reject", "owner-return", "pass-late"]),
  schedule("stateAsOne", "return-first", ["owner-return", "owner-reject"]),
  schedule("stateAsOne", "return-late-reject", ["owner-return", "pass-late", "owner-reject"]),
  schedule("stateAsOne", "return-trial", ["owner-reject", "owner-return", "trial"]),
  schedule(
    "stateAsOne",
    "return-deadline",
    ["owner-return", "trial", "owner-deadline"],
    "owner-rejected",
  ),
  schedule("stateAsOne", "deadline", ["trial", "owner-deadline", "trial-refresh"]),
  schedule("stateAsOne", "expired", ["trial", "pass-late"]),
  schedule("stateAsOne", "restore", ["trial", "pass-late", "owner-restore"]),
  schedule("restoreMatches", "left", ["preview", "apply", "write"]),
  schedule("restoreMatches", "right", ["preview", "owner-reject", "apply"]),
  schedule("restoreMatches", "retired-again", ["preview", "retire-again", "apply", "write"]),
  schedule("restoreMatches", "outdated", ["preview", "outdated-use", "apply"]),
  schedule("restoreMatches", "lock-reject", ["preview", "apply", "owner-reject", "write"]),
  schedule("restoreMatches", "lock-retired", ["preview", "apply", "retire-again", "write"]),
  schedule("restoreMatches", "stopped", ["preview", "apply", "write-half", "apply", "write"]),
  schedule("restoreMatches", "later-use", ["preview", "late-use", "preview"], "no-use"),
  schedule("restoreMatches", "rejected", ["preview", "apply"], "owner-rejected"),
];
