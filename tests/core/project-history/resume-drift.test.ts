/**
 * What a session start says about the checkout a record was written in
 * (change session-start-context, design D4): the difference and never a
 * cause, before the next steps, and nothing where the record keeps no state.
 */
import { describe, expect, test } from "bun:test";

import { branchFingerprint } from "../../../src/core/audit/lineage/git-identity.ts";
import {
  openProjectHistory,
  type ResumeCheckout,
  type ResumeRecord,
} from "../../../src/core/project-history/index.ts";
import {
  DEVICE,
  HERE,
  MAIN,
  resumeCheckout,
  resumeFacts,
  resumeRecord,
  stateOn,
} from "../../helpers/resume-facts.ts";

const THERE = `def456${"0".repeat(34)}`;
const RECORDED = `abc123${"0".repeat(34)}`;
const { resumeBlock } = await openProjectHistory().resume();

/** The line of the block between the record's own line and its request, or "". */
function driftOf(
  record: Pick<ResumeRecord, "workspace" | "files">,
  checkout: ResumeCheckout,
): string {
  const block = resumeBlock(resumeFacts({ records: [resumeRecord(record)], checkout }))!;
  return /\nLast handoff: .*\n(?:(.*)\n)?Request: /.exec(block)![1] ?? "";
}

describe("the checkout of a record and the present one", () => {
  test("the start says before the next steps: the same commit, or both ids", () => {
    const records = [resumeRecord({ workspace: stateOn(MAIN, RECORDED) })];
    const at = (commit: string): string =>
      resumeBlock(
        resumeFacts({ records, checkout: resumeCheckout({ state: stateOn(MAIN, commit) }) }),
      ) ?? "";

    const same = at(RECORDED);
    expect(same).toContain("Recorded at the same commit.");
    expect(same.indexOf("Recorded at")).toBeLessThan(same.indexOf("Next steps:"));

    const moved = at(THERE);
    expect(moved).toContain("Recorded at abc1230; this checkout is at def4560.");
    expect(moved).not.toContain("the same commit");
    expect(moved.indexOf("Recorded at")).toBeLessThan(moved.indexOf("Next steps:"));
  });

  test("a commit the checkout does not hold is named as one, an unknown answer is not", () => {
    const record = { workspace: stateOn(MAIN, RECORDED), files: [] };
    const lines = (holds: boolean | null): string =>
      driftOf(record, resumeCheckout({ holdsCommit: () => holds }));
    expect(lines(false)).toBe(
      `Recorded at abc1230, a commit this checkout does not hold; this checkout is at ${HERE.slice(0, 7)}.`,
    );
    expect(lines(null)).not.toContain("does not hold");
  });

  test("another branch is named when it is here, and the names are asked only then", () => {
    let asked = 0;
    const branches = (): string[] => {
      asked += 1;
      return [MAIN, "feat/gate"];
    };
    const drift = (branch: string): string =>
      driftOf({ workspace: stateOn(branch), files: [] }, resumeCheckout({ branches }));
    expect(drift(MAIN)).toBe("Recorded at the same commit.");
    expect(asked).toBe(0);
    expect(drift("feat/gate")).toBe(
      "Recorded at the same commit. Recorded on branch feat/gate; this checkout is on main.",
    );
    expect(drift("feat/elsewhere")).toBe(
      "Recorded at the same commit. Recorded on another branch; this checkout is on main.",
    );
  });

  test("files are looked for on this device and branch alone, and only below the checkout", () => {
    const files = [
      "/work/app-one/src/gone.ts",
      "/work/app-one/src/here.ts",
      "/work/app-one/lib/also-gone.ts",
      "/elsewhere/private.ts",
      "/work/app-one/../outside.ts",
      // Relative to a folder nobody recorded.
      "src/unknown.ts",
    ];
    const looked: string[] = [];
    const checkout = resumeCheckout({
      gone: (path) => {
        looked.push(path);
        return !path.endsWith("here.ts");
      },
    });
    const drift = (branch: string, device = DEVICE): string =>
      driftOf({ workspace: stateOn(branch, HERE, device), files }, checkout);
    expect(drift(MAIN)).toBe(
      "Recorded at the same commit. Files it names that are gone: src/gone.ts, lib/also-gone.ts.",
    );
    expect(looked.filter((path) => /elsewhere|outside|unknown/.test(path))).toEqual([]);
    looked.length = 0;
    expect(drift("feat/gate")).not.toContain("gone");
    expect(drift(MAIN, "device-two")).toBe(
      "Recorded at the same commit. Written on another device.",
    );
    expect(looked).toEqual([]);
  });

  test("at most five files are named", () => {
    const files = Array.from({ length: 9 }, (_, i) => `/work/app-one/src/file-${i}.ts`);
    const line = driftOf({ workspace: stateOn(MAIN), files }, resumeCheckout({ gone: () => true }));
    expect(line.match(/file-\d/g)).toHaveLength(5);
  });

  test("names that cannot be looked for take no place of one that can", () => {
    const files = Array.from({ length: 50 }, (_, i) => `src/relative-${i}.ts`);
    files.push("/work/app-one/src/gone.ts");
    expect(driftOf({ workspace: stateOn(MAIN), files }, resumeCheckout({ gone: () => true }))).toBe(
      "Recorded at the same commit. Files it names that are gone: src/gone.ts.",
    );
  });

  test("a long path is told by its end", () => {
    const files = [`/work/app-one/${"deep/".repeat(20)}gone.ts`];
    const line = driftOf({ workspace: stateOn(MAIN), files }, resumeCheckout({ gone: () => true }));
    expect(line).toMatch(/are gone: \.\.\.[a-z/]+\/gone\.ts\.$/);
  });

  test("a record from before the repository had its remote is of the same branch", () => {
    const repository = "app-one";
    const recorded = { ...stateOn(MAIN), repository, branch: branchFingerprint(repository, MAIN) };
    const record = { workspace: recorded, files: ["/work/app-one/gone.ts"] };
    expect(driftOf(record, resumeCheckout({ gone: () => true }))).toBe(
      "Recorded at the same commit. Files it names that are gone: gone.ts.",
    );
  });

  test("a record of a checkout on no branch looks for no file", () => {
    const { branch: _, ...detached } = stateOn(MAIN);
    const record = { workspace: detached, files: ["/work/app-one/gone.ts"] };
    expect(driftOf(record, resumeCheckout({ gone: () => true }))).toBe(
      "Recorded at the same commit.",
    );
  });

  test("a record that keeps no state, and a value either side lacks, lead to no line", () => {
    const checkout = resumeCheckout({ gone: () => true });
    expect(driftOf({ workspace: null, files: ["/work/app-one/a.ts"] }, checkout)).toBe("");
    expect(driftOf({ workspace: stateOn(MAIN), files: [] }, resumeCheckout({ state: null }))).toBe(
      "",
    );
    expect(driftOf({ workspace: { device: DEVICE }, files: [] }, resumeCheckout())).toBe("");
  });
});
