/**
 * The report of a settled write under every order of two session starts
 * (`verification/settlement-report/`): one interest file, the claim of it by
 * rename, one crash at any point and one holder that outlives the age of its
 * claim. The steps are those of the notes door over real files; a seeded
 * fault per sentence shows that the sentence is looked at.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import type { SettledRow } from "../../../src/core/brain/notes/index.ts";
import {
  interestFiles,
  newInterestFolder,
  settledRow,
  settlement,
  STAGED_AT,
  stagedWrite,
  wholeStart,
} from "../../helpers/settled-reports.ts";

setDefaultTimeout(120_000);

const ROOT = mkdtempSync(join(tmpdir(), "o2b-settled-"));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

/** The rule a control weakens, by the names of `verification/settlement-report/controls.qnt`. */
type Fault = "skip-verdict" | "mark-after" | "drop-first" | "ask-nobody";

/** One thing that happens: a step of a start, its death, the verdict, or a pause longer than a claim may stand. */
type Action = "a" | "b" | "crash-a" | "crash-b" | "settle" | "wait";

interface Outcome {
  readonly schedule: string;
  /** Reports before the last start, and with it. */
  readonly printed: number;
  readonly printedAtLast: number;
  readonly printedBeforeVerdict: number;
  /** Starts that died between their report and the deletion of its claim. */
  readonly unmarked: number;
  /** Claims given back while their holder was alive. */
  readonly misjudged: number;
  readonly files: number;
}

const WRITE = stagedWrite();

/**
 * The interest the staging leaves, recorded once and put into the folder of
 * each run as it stands: recording one syncs it to the disk, and thousands
 * of runs would take a slow disk minutes.
 */
const recorded = (() => {
  const folder = newInterestFolder(join(ROOT, "recorded"));
  settlement.recordPendingInterest(folder, WRITE);
  const [path] = interestFiles(folder);
  if (path === undefined) throw new Error("the staging left no interest");
  return { name: basename(path), bytes: readFileSync(path) };
})();

let runs = 0;

function run(schedule: ReadonlyArray<Action>, consent: boolean, fault?: Fault): Outcome {
  const folder = newInterestFolder(join(ROOT, `${runs++}`));
  let now = STAGED_AT + 60 * 60_000;
  let settled = false;
  const verdict: SettledRow[] = [settledRow(WRITE.id, 30)];
  if (consent || fault === "ask-nobody") {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, recorded.name), recorded.bytes);
  }

  const counts = { printed: 0, printedBeforeVerdict: 0, unmarked: 0, misjudged: 0 };
  const starts = new Map<"a" | "b", { steps: ReturnType<typeof begin>; at: string }>();
  const rows = (): ReadonlyArray<SettledRow> =>
    settled || fault === "skip-verdict" ? verdict : [];
  function begin(): ReturnType<typeof settlement.settledWriteReport> {
    return settlement.settledWriteReport({
      folder,
      rows,
      now: () => new Date(now),
      private: () => false,
    });
  }
  const holder = (who: "a" | "b"): boolean =>
    ["claimed", "print"].includes(starts.get(who)?.at ?? "");

  for (const action of schedule) {
    if (action === "settle") settled = true;
    else if (action === "wait") now += 61_000;
    else if (action === "crash-a" || action === "crash-b") {
      const who = action === "crash-a" ? "a" : "b";
      if (starts.get(who)?.at === "print") counts.unmarked++;
      starts.set(who, { steps: begin(), at: "dead" });
    } else {
      const start = starts.get(action) ?? { steps: begin(), at: "idle" };
      if (start.at === "dead" || start.at === "done") continue;
      const other = action === "a" ? "b" : "a";
      const claimsBefore = claimed(folder);
      const next = start.steps.next();
      if (start.at === "idle" && claimsBefore === 1 && claimed(folder) === 0 && holder(other)) {
        counts.misjudged++;
      }
      starts.set(action, { steps: start.steps, at: next.done === true ? "done" : next.value.step });
      if (next.done === true) continue;
      if (next.value.step === "claimed") weaken(folder, fault);
      if (next.value.step === "print") {
        counts.printed++;
        if (!settled) counts.printedBeforeVerdict++;
      }
    }
  }
  // The next start, long after both.
  now += 61_000;
  const last = wholeStart(folder, rows(), now) === null ? 0 : 1;
  return {
    schedule: schedule.join(" "),
    ...counts,
    printedAtLast: counts.printed + last,
    files: interestFiles(folder).length,
  };
}

/** The number of claims in the folder: every file that is not an open interest. */
function claimed(folder: string): number {
  return interestFiles(folder).filter((path) => !path.endsWith(".json")).length;
}

/** What a weakened start does to the file it just claimed. */
function weaken(folder: string, fault: Fault | undefined): void {
  for (const path of interestFiles(folder).filter((file) => !file.endsWith(".json"))) {
    if (fault === "drop-first") rmSync(path);
    if (fault === "mark-after") {
      const open = `${path.slice(0, path.indexOf(".json"))}.json`;
      writeFileSync(`${open}.new`, readFileSync(path));
      renameSync(`${open}.new`, open);
    }
  }
}

/** Every merge of the steps of the two starts. */
function merges(a: number, b: number): Action[][] {
  if (a === 0 && b === 0) return [[]];
  return [
    ...(a > 0 ? merges(a - 1, b).map((rest): Action[] => ["a", ...rest]) : []),
    ...(b > 0 ? merges(a, b - 1).map((rest): Action[] => ["b", ...rest]) : []),
  ];
}

const inserted = (schedule: Action[], at: number, action: Action): Action[] => [
  ...schedule.slice(0, at),
  action,
  ...schedule.slice(at),
];

/**
 * The four steps of each start in every order, with the verdict before all
 * or in the middle, one long pause or none, and one death or none.
 */
function schedules(): Action[][] {
  const out: Action[][] = [];
  for (const order of merges(4, 4)) {
    for (const verdictAt of [0, 3]) {
      const settled = inserted(order, verdictAt, "settle");
      out.push(settled);
      for (let i = 1; i <= settled.length; i++) {
        out.push(inserted(settled, i, "wait"), inserted(settled, i, "crash-a"));
        if (i % 2 === 0) out.push(inserted(inserted(settled, i, "wait"), i, "crash-b"));
      }
    }
  }
  return out;
}

const all = (consent: boolean): Outcome[] => schedules().map((schedule) => run(schedule, consent));

/** The sentences of the model, each as whether an outcome breaks it. */
type Breaks = (outcome: Outcome) => boolean;
const early: Breaks = (o) => o.printedBeforeVerdict > 0;
const repeated: Breaks = (o) => o.printedAtLast > 1 + o.unmarked + o.misjudged;
const lost: Breaks = (o) => o.printedAtLast === 0;
const unasked: Breaks = (o) => o.printedAtLast > 0 || o.files > 0;

/** Whether an order of the steps breaks the sentence once `fault` is seeded; the first one is enough. */
const caught = (breaks: Breaks, consent: boolean, fault: Fault): boolean =>
  schedules().some((schedule) => breaks(run(schedule, consent, fault)));

describe("two session starts and one settled write", () => {
  const asked = all(true);

  test("a report is given only after the entry settled", () => {
    expect(asked.filter((o) => o.printed > 0).length).toBeGreaterThan(500);
    expect(asked.filter(early)).toEqual([]);
    expect(caught(early, true, "skip-verdict")).toBe(true);
  });

  test("one settlement is reported once, and again only after a death past the report or a holder taken for dead", () => {
    expect(asked.some((o) => o.unmarked === 1 && o.printedAtLast === 2)).toBe(true);
    expect(asked.some((o) => o.misjudged === 1 && o.printedAtLast === 2)).toBe(true);
    expect(asked.filter(repeated)).toEqual([]);
    expect(caught(repeated, true, "mark-after")).toBe(true);
  });

  test("a settlement nobody was told of is never lost", () => {
    expect(asked.some((o) => o.printed === 0 && o.printedAtLast === 1)).toBe(true);
    expect(asked.filter(lost)).toEqual([]);
    expect(caught(lost, true, "drop-first")).toBe(true);
  });

  test("nothing is recorded and nothing is reported where nobody asked", () => {
    expect(all(false).filter(unasked)).toEqual([]);
    expect(caught(unasked, false, "ask-nobody")).toBe(true);
  });
});
