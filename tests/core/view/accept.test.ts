/**
 * A deliberate large edit of a rule page goes through `o2b view accept`
 * (`src/core/view/accept.ts`): the render still refuses an edit that
 * deletes most of the page's lines, and its report names the command; the
 * command shows what the kept edit changes and, with `--apply <id>`,
 * stores exactly that edit as the owner's records, so the next render
 * shows the page as edited. A truncated file stays refused.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isLargeEdit } from "../../../src/core/view/accept.ts";
import { catchUp } from "../../../src/core/view/catch-up.ts";
import { partitionRecords } from "../../../src/core/store/catch-up.ts";
import { sharedPreferences } from "../../../src/core/view/pages.ts";
import {
  runViewPass,
  type ViewPassOptions,
  type ViewPassReport,
} from "../../../src/core/view/render.ts";
import { claimViewWriter } from "../../helpers/view-writer.ts";
import { clockFilePath } from "../../../src/core/store/clock-store.ts";
import { StoreClockDamagedError } from "../../../src/core/store-engine/index.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { treeEntries } from "../../helpers/vault-digest.ts";
import { makeMachines, type Machines } from "./fixtures/machines.ts";
import { seedPreference } from "./fixtures/seed.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";
import { applyLargeEdit, keptLargeEdit } from "../../helpers/view-topics.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

const MON = Date.UTC(2026, 10, 2, 9, 0, 0);
let clock = MON + 5 * 86_400_000;
const now = () => clock;

let m: Machines;
let a: StoreHandle;
beforeEach(() => {
  clock = MON + 5 * 86_400_000;
  m = makeMachines(["dev-a"], "o2b-view-accept-");
  a = m.open("dev-a");
  for (let i = 0; i < 10; i++) {
    seedPreference(a, MON + i, `pref-r${i}`, {
      principle: `Invented rule ${i} about how the owner works.`,
      status: "confirmed",
    });
  }
  claimViewWriter(a, { agent: "t", now });
  pass();
  pass();
});
afterEach(() => m.cleanup());

function pass(hooks?: ViewPassOptions["hooks"]): ViewPassReport {
  clock += 1000;
  return runViewPass(a, {
    pulse: VIEW_PULSE,
    board: VIEW_BOARD,
    rules: VIEW_RULES,
    topics: VIEW_TOPICS,
    target: m.view("dev-a"),
    vault: null,
    agent: "t",
    now,
    ...(hooks !== undefined ? { hooks } : {}),
  });
}

const path = () => join(m.view("dev-a"), "about-me.md");

function status(id: string): unknown {
  const prefs = sharedPreferences(partitionRecords(catchUp(a, now), "shared"));
  return prefs.find((p) => p.id === id)!.fields["status"];
}

describe("a large edit of About me", () => {
  test("is refused by the render, named by the report, shown with its counts and applied by the owner's command", () => {
    const lines = readFileSync(path(), "utf8").split("\n");
    // Keep rules 0 and 9, delete the eight between: most of the page's lines.
    const kept = lines.filter((l) => !/^- Invented rule [1-8] /u.test(l));
    writeFileSync(path(), kept.join("\n"));
    const report = pass();
    expect(report.status).toBe("rendered");
    const about =
      report.status === "rendered" ? report.pages.find((p) => p.page === "about-me.md") : undefined;
    expect(about!.detail).toContain("it deletes most of the page's lines");
    expect(about!.detail).toContain("o2b view accept about-me.md --as-owner");
    expect(status("pref-r3")).toBe("confirmed");

    const found = keptLargeEdit(a, "about-me.md", now);
    expect(isLargeEdit(found)).toBe(true);
    if (!isLargeEdit(found)) return;
    expect(found.counts).toEqual({ retired: 8, hidden: 0, reworded: 0, added: 0 });

    expect(() =>
      applyLargeEdit(a, "about-me.md", "not-the-id", { agent: "owner", vault: null, now }),
    ).toThrow(/is not the newest kept large edit/);
    applyLargeEdit(a, "about-me.md", found.id, { agent: "owner", vault: null, now });
    pass();
    for (let i = 1; i <= 8; i++) expect(status(`pref-r${i}`)).toBe("retired");
    expect(status("pref-r0")).toBe("confirmed");
    expect(status("pref-r9")).toBe("confirmed");
    const page = readFileSync(path(), "utf8");
    expect(page).toContain("Invented rule 0 ");
    expect(page).toContain("Invented rule 9 ");
    expect(page).not.toContain("Invented rule 4 ");
  });

  test("a truncated file stays refused: the command applies nothing", () => {
    const text = readFileSync(path(), "utf8");
    // Cut the file in the middle of the third rule line.
    const cut = text.slice(0, text.indexOf("Invented rule 2") + 8);
    writeFileSync(path(), cut);
    pass();
    const found = keptLargeEdit(a, "about-me.md", now);
    expect(isLargeEdit(found)).toBe(false);
    if (!isLargeEdit(found)) expect(found.reason).toContain("truncated file");
    for (let i = 0; i < 10; i++) expect(status(`pref-r${i}`)).toBe("confirmed");
  });
});

describe("a kept large edit is accepted once", () => {
  function deleteMost(): void {
    const lines = readFileSync(path(), "utf8").split("\n");
    writeFileSync(path(), lines.filter((l) => !/^- Invented rule [1-8] /u.test(l)).join("\n"));
    pass();
  }

  test("after it was applied, it is no longer offered and cannot be applied again", () => {
    deleteMost();
    const found = keptLargeEdit(a, "about-me.md", now);
    if (!isLargeEdit(found)) throw new Error(found.reason);
    applyLargeEdit(a, "about-me.md", found.id, { agent: "owner", vault: null, now });
    pass();
    expect(isLargeEdit(keptLargeEdit(a, "about-me.md", now))).toBe(false);
    expect(() =>
      applyLargeEdit(a, "about-me.md", found.id, { agent: "owner", vault: null, now }),
    ).toThrow();
  });

  test("over a damaged clock it is refused by name before its text is stored, and applies once the clock reads again", () => {
    deleteMost();
    const found = keptLargeEdit(a, "about-me.md", now);
    if (!isLargeEdit(found)) throw new Error(found.reason);
    const clockPath = clockFilePath(a.deviceStateDir, a.device);
    const saved = readFileSync(clockPath, "utf8");
    writeFileSync(clockPath, "half a clo");
    const before = treeEntries(m.root("dev-a"));
    const apply = () =>
      applyLargeEdit(a, "about-me.md", found.id, { agent: "owner", vault: null, now });
    expect(apply).toThrow(StoreClockDamagedError);
    expect(treeEntries(m.root("dev-a"))).toEqual(before);
    writeFileSync(clockPath, saved);
    expect(apply().id).toBe(found.id);
  });

  test("a newer edit of the page since makes the refused one stale", () => {
    deleteMost();
    // The render put the page back; the owner then rewords one line.
    const text = readFileSync(path(), "utf8");
    writeFileSync(path(), text.replace("Invented rule 5 ", "Reworded rule 5 "));
    pass();
    const found = keptLargeEdit(a, "about-me.md", now);
    expect(isLargeEdit(found)).toBe(false);
  });

  /** The text of the page without eight of its rules. */
  function large(): string {
    const lines = readFileSync(path(), "utf8").split("\n");
    return lines.filter((l) => !/^- (?:Invented|Reworded) rule [1-8] /u.test(l)).join("\n");
  }

  test("made again after a newer edit it is offered again, over the page as it is now", () => {
    const wanted = large();
    writeFileSync(path(), wanted);
    pass();
    const first = keptLargeEdit(a, "about-me.md", now);
    if (!isLargeEdit(first)) throw new Error(first.reason);
    const text = readFileSync(path(), "utf8");
    writeFileSync(path(), text.replace("Invented rule 5 ", "Reworded rule 5 "));
    pass();
    expect(large()).toBe(wanted);
    writeFileSync(path(), wanted);
    pass();
    const again = keptLargeEdit(a, "about-me.md", now);
    if (!isLargeEdit(again)) throw new Error(again.reason);
    expect(again.id).not.toBe(first.id);
    expect(again.counts).toEqual({ retired: 8, hidden: 0, reworded: 0, added: 0 });
    // Still never read by itself: only the owner's command applies it.
    expect(status("pref-r5")).toBe("confirmed");
    applyLargeEdit(a, "about-me.md", again.id, { agent: "owner", vault: null, now });
    pass();
    expect(status("pref-r5")).toBe("retired");
  });

  test("made again with no render in between, the newest edit is the one offered", () => {
    const wanted = large();
    // Another program holds the page: each pass keeps the edit and cannot replace it.
    const beforeCapture = (): void => {
      throw Object.assign(new Error("the page is held"), { code: "EBUSY" });
    };
    for (const text of [wanted, `${wanted}\n- My own line.\n`, wanted]) {
      writeFileSync(path(), text);
      pass({ beforeCapture });
    }
    const found = keptLargeEdit(a, "about-me.md", now);
    if (!isLargeEdit(found)) throw new Error(found.reason);
    expect(found.counts).toEqual({ retired: 8, hidden: 0, reworded: 0, added: 0 });
  });

  test("made again after the days it was kept, it is offered again", () => {
    const wanted = large();
    writeFileSync(path(), wanted);
    pass();
    clock += 40 * 86_400_000;
    pass();
    expect(isLargeEdit(keptLargeEdit(a, "about-me.md", now))).toBe(false);
    writeFileSync(path(), wanted);
    pass();
    expect(isLargeEdit(keptLargeEdit(a, "about-me.md", now))).toBe(true);
  });

  test("an old copy a sync tool brings back does not take the place of a newer kept edit", () => {
    const old = large();
    writeFileSync(path(), old);
    pass();
    writeFileSync(path(), `${old}\n- My own line.\n`);
    pass();
    const newer = keptLargeEdit(a, "about-me.md", now);
    if (!isLargeEdit(newer)) throw new Error(newer.reason);
    writeFileSync(join(m.view("dev-a"), "about-me.sync-conflict-20261107-120000-ABCDEFG.md"), old);
    pass();
    const found = keptLargeEdit(a, "about-me.md", now);
    if (!isLargeEdit(found)) throw new Error(found.reason);
    expect(found.id).toBe(newer.id);
  });
});
