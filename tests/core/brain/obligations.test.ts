import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { test, expect, beforeEach, afterEach } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  addObligation,
  completeObligation,
  listObligations,
  nextDueDate,
  parseCadence,
  removeObligation,
  resolveObligationTarget,
  showObligation,
} from "../../../src/core/commitments/obligations.ts";
import {
  ObligationError,
  ObligationOccurrenceDone,
} from "../../../src/core/commitments/obligation-occurrence.ts";
import { BrainSnapshotError, listSnapshots } from "../../../src/core/snapshots/snapshot.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import {
  clearOriginChannel,
  ORIGIN_CHANNEL,
  setOriginChannel,
} from "../../../src/core/origin-channel.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { SIGNAL_STATE_KIND } from "../../../src/core/store/fold-signals.ts";
import { wholeLaneStoreFold } from "../../../src/core/store/lane-fold-cache.ts";
import { LaneEntryChangedError } from "../../../src/core/store/lane-authority.ts";
import { readStoreEntities } from "../../../src/core/store/read/store-entities.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { storeOnlyMode } from "../../../src/core/store/store-only.ts";
import type { ServerContext } from "../../../src/mcp/tool-contract.ts";
import { buildToolTable, findTool } from "../../../src/mcp/tools.ts";
import { capitalised, wordsOutsideLatin } from "../../helpers/unicode-samples.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";
import { switchDevice } from "./store-only/fixtures.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";

const NOW = new Date("2026-06-19T12:00:00Z");

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-obligations-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

test("parseCadence accepts the canonical set and every-N-days", () => {
  expect(parseCadence("weekly")).toBe("weekly");
  expect(parseCadence("MONTHLY")).toBe("monthly");
  expect(parseCadence("every-10-days")).toBe("every-10-days");
  expect(() => parseCadence("fortnightly")).toThrow(ObligationError);
  expect(() => parseCadence("every-0-days")).toThrow(ObligationError);
});

test("nextDueDate is deterministic calendar math", () => {
  expect(nextDueDate("daily", "2026-06-19")).toBe("2026-06-20");
  expect(nextDueDate("weekly", "2026-06-19")).toBe("2026-06-26");
  expect(nextDueDate("biweekly", "2026-06-19")).toBe("2026-07-03");
  expect(nextDueDate("monthly", "2026-06-19")).toBe("2026-07-19");
  expect(nextDueDate("quarterly", "2026-06-19")).toBe("2026-09-19");
  expect(nextDueDate("yearly", "2026-06-19")).toBe("2027-06-19");
  expect(nextDueDate("every-3-days", "2026-06-19")).toBe("2026-06-22");
});

test("monthly cadence clamps to the last day of a short month", () => {
  expect(nextDueDate("monthly", "2026-01-31")).toBe("2026-02-28");
  expect(nextDueDate("monthly", "2028-01-31")).toBe("2028-02-29"); // leap year
});

test("addObligation creates a page with next_due at the anchor", () => {
  const page = addObligation(vault, {
    title: "Weekly Review",
    cadence: "weekly",
    agent: "test-agent",
    anchor: "2026-06-22",
    now: NOW,
  });
  expect(page.slug).toBe("weekly-review");
  expect(page.cadence).toBe("weekly");
  expect(page.anchor).toBe("2026-06-22");
  expect(page.nextDue).toBe("2026-06-22");
  expect(page.lastDone).toBeNull();
  expect(page.path.endsWith(join("Brain", "obligations", "weekly-review.md"))).toBe(true);
  expect(readFileSync(page.path, "utf8")).toContain("cadence: weekly");
});

test("addObligation defaults the anchor to today", () => {
  const page = addObligation(vault, {
    title: "Standup",
    cadence: "daily",
    agent: "a",
    now: NOW,
  });
  expect(page.anchor).toBe("2026-06-19");
  expect(page.nextDue).toBe("2026-06-19");
});

test("addObligation rejects an invalid cadence and a duplicate slug", () => {
  expect(() =>
    addObligation(vault, { title: "X", cadence: "never", agent: "a", now: NOW }),
  ).toThrow(ObligationError);
  addObligation(vault, { title: "Dup", cadence: "weekly", agent: "a", now: NOW });
  expect(() =>
    addObligation(vault, { title: "Dup", cadence: "weekly", agent: "a", now: NOW }),
  ).toThrow(/already exists/);
});

test("completeObligation records a completion and advances next_due", () => {
  addObligation(vault, {
    title: "Monthly Report",
    cadence: "monthly",
    agent: "a",
    anchor: "2026-06-01",
    now: NOW,
  });
  const done = completeObligation(vault, { slug: "monthly-report", date: "2026-06-01" });
  expect(done.lastDone).toBe("2026-06-01");
  expect(done.nextDue).toBe("2026-07-01");
  expect(done.completions).toEqual(["2026-06-01"]);

  const again = completeObligation(vault, { slug: "monthly-report", date: "2026-07-03" });
  expect(again.nextDue).toBe("2026-08-03");
  expect(again.completions).toEqual(["2026-07-03", "2026-06-01"]);
});

test("completeObligation throws for an unknown obligation", () => {
  expect(() => completeObligation(vault, { slug: "ghost" })).toThrow(/no obligation/);
});

test("listObligations sorts by next_due and flags overdue", () => {
  addObligation(vault, {
    title: "Soon",
    cadence: "weekly",
    agent: "a",
    anchor: "2026-06-25",
    now: NOW,
  });
  addObligation(vault, {
    title: "Past",
    cadence: "weekly",
    agent: "a",
    anchor: "2026-06-10",
    now: NOW,
  });
  const items = listObligations(vault, { now: NOW });
  expect(items.map((i) => i.slug)).toEqual(["past", "soon"]);
  expect(items[0]!.overdue).toBe(true);
  expect(items[0]!.daysUntilDue).toBe(-9);
  expect(items[1]!.overdue).toBe(false);
  expect(items[1]!.daysUntilDue).toBe(6);

  const overdueOnly = listObligations(vault, { now: NOW, overdueOnly: true });
  expect(overdueOnly.map((i) => i.slug)).toEqual(["past"]);
});

test("showObligation reads back round-trip and survives completions", () => {
  addObligation(vault, {
    title: "Backup Audit",
    cadence: "quarterly",
    agent: "a",
    anchor: "2026-06-19",
    notes: "Verify offsite encryption keys.",
    now: NOW,
  });
  completeObligation(vault, { slug: "backup-audit", date: "2026-06-19" });
  const page = showObligation(vault, "backup-audit");
  expect(page).not.toBeNull();
  expect(page!.notes).toBe("Verify offsite encryption keys.");
  expect(page!.nextDue).toBe("2026-09-19");
  expect(page!.lastDone).toBe("2026-06-19");
});

test("removeObligation archives the page and clears the active file", () => {
  const page = addObligation(vault, { title: "Old", cadence: "weekly", agent: "a", now: NOW });
  const result = removeObligation(vault, "old", SNAPSHOT_GATE);
  expect(existsSync(page.path)).toBe(false);
  expect(existsSync(result.archivePath)).toBe(true);
  expect(result.archivePath).toContain(join("obligations", "archive", "old.md"));
  expect(showObligation(vault, "old")).toBeNull();
});

test("removeObligation leaves the page active and writes no archive copy when no recovery point can be written", () => {
  const page = addObligation(vault, { title: "Kept", cadence: "weekly", agent: "a", now: NOW });
  const snapshots = join(vault, "Brain", ".snapshots");
  rmSync(snapshots, { recursive: true, force: true });
  writeFileSync(snapshots, "not a directory\n");
  expect(() => removeObligation(vault, "kept", SNAPSHOT_GATE)).toThrow(BrainSnapshotError);
  expect(existsSync(page.path)).toBe(true);
  expect(existsSync(join(vault, "Brain", "obligations", "archive", "kept.md"))).toBe(false);
});

test("brain_obligation takes its own recovery point on each call, never the point of an earlier call", async () => {
  // The tool builds its gate inside the call: a gate kept by the server
  // would run every later removal behind the first call's archive.
  addObligation(vault, { title: "First", cadence: "weekly", agent: "a", now: NOW });
  addObligation(vault, { title: "Second", cadence: "weekly", agent: "a", now: NOW });
  const ctx: ServerContext = {
    protectToOwner: restrictToOwner,
    vault,
    configPath: null,
    repoRoot: null,
    reach: TRANSPORT_REACH.local,
  };
  const tool = findTool(buildToolTable("full"), "brain_obligation");
  setOriginChannel(ORIGIN_CHANNEL.mcpTool);
  try {
    await tool.handler(ctx, { operation: "remove", slug: "first" });
    await tool.handler(ctx, { operation: "remove", slug: "second" });
  } finally {
    clearOriginChannel();
  }
  expect(listSnapshots(vault).snapshots).toHaveLength(2);
});

test("rejects an unparseable anchor date", () => {
  expect(() =>
    addObligation(vault, {
      title: "Bad",
      cadence: "weekly",
      agent: "a",
      anchor: "2026-13-40",
      now: NOW,
    }),
  ).toThrow(ObligationError);
});

test("rejects overflow calendar dates instead of normalizing them", () => {
  expect(() =>
    addObligation(vault, {
      title: "Impossible Anchor",
      cadence: "weekly",
      agent: "a",
      anchor: "2026-02-31",
      now: NOW,
    }),
  ).toThrow(ObligationError);

  addObligation(vault, {
    title: "Possible Anchor",
    cadence: "weekly",
    agent: "a",
    anchor: "2026-02-28",
    now: NOW,
  });
  expect(() => completeObligation(vault, { slug: "possible-anchor", date: "2026-04-31" })).toThrow(
    ObligationError,
  );
});

/**
 * Move an obligation page to the name an older release gave it: a title's
 * words outside the Latin script were dropped from its slug, and a device-name title
 * ("NUL") kept the bare device name. No migration renames these pages.
 */
/** Two lowercase words of cased letters outside the Latin script. */
const [CHECK_WORD, OTHER_WORD] = wordsOutsideLatin(2, 7, "lower") as [string, string];
/** A title whose only Latin words are "release checklist". */
const CHECK_TITLE = `${capitalised(CHECK_WORD)} release checklist`;
/** Another title that shared the old Latin-only slug `release-checklist`. */
const OTHER_TITLE = `${capitalised(OTHER_WORD)} release checklist`;

function storeUnderOldSlug(slug: string, oldSlug: string): void {
  const dir = join(vault, "Brain", "obligations");
  renameSync(join(dir, `${slug}.md`), join(dir, `${oldSlug}.md`));
}

test("an obligation stored under its old Latin-only slug is found by its title", () => {
  const title = CHECK_TITLE;
  const page = addObligation(vault, { title, cadence: "weekly", agent: "t", now: NOW });
  storeUnderOldSlug(page.slug, "release-checklist");
  expect(showObligation(vault, title)?.slug).toBe("release-checklist");
  const done = completeObligation(vault, { slug: title, date: "2026-06-19" });
  expect(done.lastDone).toBe("2026-06-19");
  expect(done.path).toBe(join(vault, "Brain", "obligations", "release-checklist.md"));
  // A different title that shared the old slug does not reach it.
  expect(showObligation(vault, OTHER_TITLE)).toBeNull();
  const removed = removeObligation(vault, title, SNAPSHOT_GATE);
  expect(removed.archivePath).toBe(
    join(vault, "Brain", "obligations", "archive", "release-checklist.md"),
  );
});

test("a resolved target names one page: a page that appears under the new slug later is not taken instead", () => {
  const title = CHECK_TITLE;
  const page = addObligation(vault, { title, cadence: "weekly", agent: "t", now: NOW });
  storeUnderOldSlug(page.slug, "release-checklist");
  const target = resolveObligationTarget(vault, title);
  expect(target.stem).toBe("release-checklist");
  // Another writer puts a page under the new slug after the target was resolved.
  const dir = join(vault, "Brain", "obligations");
  writeFileSync(
    join(dir, `${CHECK_WORD}-release-checklist.md`),
    readFileSync(join(dir, "release-checklist.md"), "utf8").replace(
      "cadence: weekly",
      "cadence: daily",
    ),
  );
  expect(showObligation(vault, target)?.cadence).toBe("weekly");
  const done = completeObligation(vault, { slug: target, date: "2026-06-19" });
  expect(done.path).toBe(join(vault, "Brain", "obligations", "release-checklist.md"));
  expect(removeObligation(vault, target, SNAPSHOT_GATE).slug).toBe("release-checklist");
  expect(showObligation(vault, title)?.cadence).toBe("daily");
});

// Windows reserves the device names with any extension, so `nul.md` cannot be made there.
test.skipIf(IS_WINDOWS)(
  "an obligation stored under a bare device name stays showable, completable and removable",
  () => {
    const page = addObligation(vault, { title: "NUL", cadence: "weekly", agent: "t", now: NOW });
    storeUnderOldSlug(page.slug, "nul");
    // The listed slug is the stored one, and every operation takes it back.
    expect(listObligations(vault, { now: NOW }).map((o) => o.slug)).toEqual(["nul"]);
    expect(showObligation(vault, "nul")?.title).toBe("NUL");
    expect(showObligation(vault, "NUL")?.slug).toBe("nul");
    expect(completeObligation(vault, { slug: "nul", date: "2026-06-19" }).lastDone).toBe(
      "2026-06-19",
    );
    const removed = removeObligation(vault, "nul", SNAPSHOT_GATE);
    expect(removed.archivePath).toBe(join(vault, "Brain", "obligations", "archive", "nul.md"));
    expect(listObligations(vault, { now: NOW })).toEqual([]);
  },
);

test.skipIf(IS_WINDOWS)("adding the title of an old device-name page again is refused", () => {
  const page = addObligation(vault, { title: "NUL", cadence: "weekly", agent: "t", now: NOW });
  storeUnderOldSlug(page.slug, "nul");
  expect(() =>
    addObligation(vault, { title: "NUL", cadence: "weekly", agent: "t", now: NOW }),
  ).toThrow(/obligation already exists: nul /);
  expect(listObligations(vault, { now: NOW })).toHaveLength(1);
});

test("adding the title of an obligation stored under its old Latin-only slug is refused, another title is not", () => {
  const title = CHECK_TITLE;
  const page = addObligation(vault, { title, cadence: "weekly", agent: "t", now: NOW });
  storeUnderOldSlug(page.slug, "release-checklist");
  expect(() => addObligation(vault, { title, cadence: "weekly", agent: "t", now: NOW })).toThrow(
    /obligation already exists: release-checklist /,
  );
  const other = addObligation(vault, {
    title: OTHER_TITLE,
    cadence: "weekly",
    agent: "t",
    now: NOW,
  });
  expect(other.slug).toBe(`${OTHER_WORD}-release-checklist`);
});

// ---------------------------------------------------------------------------
// The occurrence guard, `last_due` and the successor rule (task-board design
// D5.2; closing review part 1 findings 2 and 3).
// ---------------------------------------------------------------------------

/** A daily obligation whose first occurrence is due the day after `NOW`. */
function dailyDueTomorrow(title = "Water Plants"): string {
  return addObligation(vault, {
    title,
    cadence: "daily",
    agent: "a",
    anchor: "2026-06-20",
    now: NOW,
  }).slug;
}

/** A weekly obligation whose first occurrence is due on 2026-06-10. */
function weeklyDueOnTheTenth(title = "Weekly Sync"): string {
  return addObligation(vault, {
    title,
    cadence: "weekly",
    agent: "a",
    anchor: "2026-06-10",
    now: NOW,
  }).slug;
}

/** What `fn` throws, or null. */
function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
    return null;
  } catch (err) {
    return err;
  }
}

test("a completion naming the page's next_due completes it and writes last_due", () => {
  const slug = weeklyDueOnTheTenth();
  const done = completeObligation(vault, { slug, occurrence: "2026-06-10", date: "2026-06-10" });
  expect(done.lastDue).toBe("2026-06-10");
  expect(readFileSync(done.path, "utf8")).toContain("last_due: 2026-06-10\n");
  expect(showObligation(vault, slug)?.lastDue).toBe("2026-06-10");
});

test("last_due is the occurrence completed and last_done the completion date, early and late", () => {
  const early = dailyDueTomorrow();
  const earlyDone = completeObligation(vault, {
    slug: early,
    occurrence: "2026-06-20",
    date: "2026-06-19",
  });
  expect({ lastDue: earlyDone.lastDue, lastDone: earlyDone.lastDone }).toEqual({
    lastDue: "2026-06-20",
    lastDone: "2026-06-19",
  });
  const late = weeklyDueOnTheTenth();
  const lateDone = completeObligation(vault, {
    slug: late,
    occurrence: "2026-06-10",
    date: "2026-06-13",
  });
  expect({ lastDue: lateDone.lastDue, lastDone: lateDone.lastDone }).toEqual({
    lastDue: "2026-06-10",
    lastDone: "2026-06-13",
  });
  expect(showObligation(vault, late)).toMatchObject({
    lastDue: "2026-06-10",
    lastDone: "2026-06-13",
  });
});

test("a completion naming another occurrence throws ObligationOccurrenceDone and leaves the file", () => {
  const slug = weeklyDueOnTheTenth();
  const path = showObligation(vault, slug)!.path;
  const before = readFileSync(path);
  const err = thrownBy(() =>
    completeObligation(vault, { slug, occurrence: "2026-06-17", date: "2026-06-10" }),
  );
  expect(err).toBeInstanceOf(ObligationOccurrenceDone);
  expect(err).toBeInstanceOf(ObligationError);
  expect(readFileSync(path).equals(before)).toBe(true);
});

test("without an occurrence the completed occurrence is the page's next_due", () => {
  const slug = weeklyDueOnTheTenth();
  const done = completeObligation(vault, { slug, date: "2026-06-11" });
  expect(done.lastDue).toBe("2026-06-10");
  expect(done.lastDone).toBe("2026-06-11");
});

test("the successor follows the occurrence completed early, with and without the occurrence", () => {
  const named = dailyDueTomorrow("Water Plants");
  const viaOccurrence = completeObligation(vault, {
    slug: named,
    occurrence: "2026-06-20",
    date: "2026-06-19",
  });
  expect(viaOccurrence.nextDue).toBe("2026-06-21");
  const bare = dailyDueTomorrow("Feed Fish");
  expect(completeObligation(vault, { slug: bare, date: "2026-06-19" }).nextDue).toBe("2026-06-21");
});

test("the board-first retry: a second completion of the same occurrence throws and writes nothing", () => {
  const slug = dailyDueTomorrow();
  completeObligation(vault, { slug, occurrence: "2026-06-20", date: "2026-06-19" });
  const path = showObligation(vault, slug)!.path;
  const before = readFileSync(path);
  const err = thrownBy(() =>
    completeObligation(vault, { slug, occurrence: "2026-06-20", date: "2026-06-19" }),
  );
  expect(err).toBeInstanceOf(ObligationOccurrenceDone);
  expect(readFileSync(path).equals(before)).toBe(true);
  expect(showObligation(vault, slug)).toMatchObject({
    nextDue: "2026-06-21",
    completions: ["2026-06-19"],
  });
});

test("the obligation command first: a later completion naming that occurrence throws", () => {
  const slug = dailyDueTomorrow();
  completeObligation(vault, { slug, date: "2026-06-19" });
  const path = showObligation(vault, slug)!.path;
  const before = readFileSync(path);
  expect(
    thrownBy(() =>
      completeObligation(vault, { slug, occurrence: "2026-06-20", date: "2026-06-19" }),
    ),
  ).toBeInstanceOf(ObligationOccurrenceDone);
  expect(readFileSync(path).equals(before)).toBe(true);
});

test("a weekly occurrence completed early steps from the completion date, late keeps today's rule", () => {
  const early = weeklyDueOnTheTenth("Early Sync");
  expect(completeObligation(vault, { slug: early, date: "2026-06-08" }).nextDue).toBe("2026-06-15");
  const late = weeklyDueOnTheTenth("Late Sync");
  const lateDone = completeObligation(vault, { slug: late, date: "2026-06-13" });
  expect(lateDone.nextDue).toBe("2026-06-20");
  expect(lateDone.lastDue).toBe("2026-06-10");
});

test("a page written without last_due reads with lastDue null", () => {
  const slug = weeklyDueOnTheTenth();
  const path = showObligation(vault, slug)!.path;
  expect(readFileSync(path, "utf8")).not.toContain("last_due");
  writeFileSync(
    path,
    readFileSync(path, "utf8").replace("last_done: \n", "last_done: 2026-06-03\n"),
    "utf8",
  );
  expect(showObligation(vault, slug)).toMatchObject({ lastDue: null, lastDone: "2026-06-03" });
});

test("two completions of one occurrence started together through a barrier complete it once", async () => {
  const slug = dailyDueTomorrow();
  const script = join(vault, "complete-occurrence.ts");
  const modulePath = join(import.meta.dir, "../../../src/core/commitments/obligations.ts");
  writeFileSync(
    script,
    [
      `import { completeObligation, ObligationOccurrenceDone } from ${JSON.stringify(modulePath)};`,
      "const [vault, slug, startAt] = process.argv.slice(2);",
      "while (Date.now() < Number(startAt)) Bun.sleepSync(1);",
      "try {",
      '  completeObligation(vault, { slug, occurrence: "2026-06-20", date: "2026-06-19" });',
      '  console.log("done");',
      "} catch (err) {",
      "  if (!(err instanceof ObligationOccurrenceDone)) throw err;",
      '  console.log("already");',
      "}",
    ].join("\n"),
    "utf8",
  );
  const startAt = String(Date.now() + 1_500);
  const children = [0, 1].map(() =>
    Bun.spawn([process.execPath, script, vault, slug, startAt], {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env },
    }),
  );
  const answers = await Promise.all(
    children.map(async (child) => {
      const out = await new Response(child.stdout).text();
      const err = await new Response(child.stderr).text();
      expect({ code: await child.exited, err }).toEqual({ code: 0, err: "" });
      return out.trim();
    }),
  );
  expect(answers.toSorted()).toEqual(["already", "done"]);
  expect(showObligation(vault, slug)).toMatchObject({
    nextDue: "2026-06-21",
    completions: ["2026-06-19"],
  });
}, 60_000);

/**
 * A shard another device wrote that this process has read, then gone, so
 * the next lane base is read while the fold may miss a record: the 2.0.5
 * version check refuses a write over it as incomplete (the same fixture as
 * `tests/core/store/lane-standing.test.ts` case (i)).
 */
function openLaneGap(storeRoot: string): void {
  const peerShard = appendRecord(openStore({ root: storeRoot, device: "dev-b" }), {
    partition: "shared",
    stream: "events",
    kind: SIGNAL_STATE_KIND,
    agent: "u",
    body: { authority: "human", signal: "sig-elsewhere", fields: { topic: "elsewhere" } },
  }).path;
  readStoreEntities();
  wholeLaneStoreFold();
  rmSync(peerShard);
}

test("on a switched store the occurrence guard answers before the 2.0.5 version check", () => {
  const env = makeStoreEnv("o2b-obligation-occurrence-switched-", { legacyTree: false });
  try {
    switchDevice(env.storeRoot);
    expect(storeOnlyMode({ vault: env.vault }).storeOnly).toBe(true);
    const slug = addObligation(env.vault, {
      title: "Weekly Sync",
      cadence: "weekly",
      agent: "a",
      anchor: "2026-06-10",
      now: NOW,
    }).slug;
    openLaneGap(env.storeRoot);
    const stale = thrownBy(() =>
      completeObligation(env.vault, { slug, occurrence: "2026-06-03", date: "2026-06-10" }),
    );
    const current = thrownBy(() =>
      completeObligation(env.vault, { slug, occurrence: "2026-06-10", date: "2026-06-10" }),
    );
    expect({
      staleIsOccurrenceDone: stale instanceof ObligationOccurrenceDone,
      staleIsChanged: stale instanceof LaneEntryChangedError,
      currentIsChanged: current instanceof LaneEntryChangedError,
      nextDue: showObligation(env.vault, slug)?.nextDue,
    }).toEqual({
      staleIsOccurrenceDone: true,
      staleIsChanged: false,
      currentIsChanged: true,
      nextDue: "2026-06-10",
    });
  } finally {
    env.cleanup();
  }
});

test("o2b brain obligation done and brain_obligation show the corrected successor", async () => {
  const env = makeStoreEnv("o2b-obligation-successor-surfaces-");
  try {
    const add = (title: string) =>
      runCli(
        [
          "brain",
          "obligation",
          "add",
          "--title",
          title,
          "--cadence",
          "daily",
          "--anchor",
          "2026-06-20",
          "--json",
        ],
        { env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath } },
      );
    // In-process CLI runs cannot overlap: one after the other.
    const water = await add("Water Plants");
    const fish = await add("Feed Fish");
    expect([water.returncode, fish.returncode]).toEqual([0, 0]);
    const viaCli = await runCli(
      ["brain", "obligation", "done", "--slug", "water-plants", "--date", "2026-06-19", "--json"],
      { env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath } },
    );
    expect(viaCli.returncode).toBe(0);
    expect(JSON.parse(viaCli.stdout).obligation.next_due).toBe("2026-06-21");
    const ctx: ServerContext = {
      protectToOwner: restrictToOwner,
      vault: env.vault,
      configPath: env.configPath,
      repoRoot: null,
      reach: TRANSPORT_REACH.local,
    };
    setOriginChannel(ORIGIN_CHANNEL.mcpTool);
    try {
      const viaTool = (await findTool(buildToolTable("full"), "brain_obligation").handler(ctx, {
        operation: "done",
        slug: "feed-fish",
        date: "2026-06-19",
      })) as { obligation: { next_due: string } };
      expect(viaTool.obligation.next_due).toBe("2026-06-21");
    } finally {
      clearOriginChannel();
    }
  } finally {
    env.cleanup();
  }
}, 60_000);
