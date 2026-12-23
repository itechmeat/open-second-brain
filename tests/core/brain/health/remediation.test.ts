import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * Dependency-ordered remediation planner + executor (F5).
 *
 * planRemediation turns findings into a deterministically-ordered plan
 * that classifies each step auto-safe (deterministic, reversible, no
 * judgment) or needs-review. applyRemediation mutates nothing under
 * dry-run, applies only auto-safe steps otherwise, and stops at a step
 * cap. The single auto-safe action is a lossless content-hash re-stamp.
 */

import { doctorRulePolicy as testRulePolicy } from "../../../helpers/doctor-policy.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MissingOperationError } from "../../../../src/core/paths/index.ts";
import { computeContentHash } from "../../../../src/core/integrity/index.ts";
import { brainDirs } from "../../../../src/core/brain/paths.ts";
import { parsePreference, writePreference } from "../../../../src/core/rules/preference.ts";
import {
  applyRemediation,
  collectWidePermissions,
  planRemediation,
} from "../../../../src/core/brain/doctor/health/remediation.ts";
import { BRAIN_PREFERENCE_STATUS } from "../../../../src/core/brain/types.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-remediation-"));
  mkdirSync(brainDirs(vault).preferences, { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function writeDriftedPref(
  slug: string,
  status: "confirmed" | "unconfirmed" = BRAIN_PREFERENCE_STATUS.confirmed,
): void {
  writePreference(
    vault,
    {
      slug,
      topic: slug,
      principle: "always write tests first in production code",
      created_at: "2026-05-01T00:00:00Z",
      unconfirmed_until: "2026-05-08T00:00:00Z",
      ...(status === "confirmed" ? { confirmed_at: "2026-05-08T00:00:00Z" } : {}),
      status,
      evidenced_by: [],
      content_hash: "0000000000000000000000000000000000000000000000000000000000000000",
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      overwrite: true,
      configPath: defaultConfigPath(),
    },
  );
}

const allFindings = {
  driftedSlugs: ["b-drift", "a-drift"],
  contradictions: [{ aId: "pref-x", bId: "pref-y" }],
  staleClaims: [{ id: "pref-stale" }],
  conceptGaps: [{ term: "kanban" }],
};

describe("planRemediation", () => {
  test("classifies drift auto-safe and everything else needs-review", () => {
    const plan = planRemediation(allFindings, { stepCap: 10 });
    const auto = plan.steps.filter((s) => s.classification === "auto-safe");
    const review = plan.steps.filter((s) => s.classification === "needs-review");
    expect(auto.map((s) => s.code)).toEqual(["content-hash-drift", "content-hash-drift"]);
    expect(review.map((s) => s.code).toSorted()).toEqual([
      "concept-gap",
      "contradictory-preferences",
      "stale-claim",
    ]);
  });

  test("orders auto-safe structural fixes before semantic review steps", () => {
    const plan = planRemediation(allFindings, { stepCap: 10 });
    const firstReview = plan.steps.findIndex((s) => s.classification === "needs-review");
    const lastAuto = plan.steps.map((s) => s.classification).lastIndexOf("auto-safe");
    expect(lastAuto).toBeLessThan(firstReview);
  });

  test("orders deterministically by target within a code", () => {
    const plan = planRemediation(allFindings, { stepCap: 10 });
    const driftTargets = plan.steps
      .filter((s) => s.code === "content-hash-drift")
      .map((s) => s.target);
    expect(driftTargets).toEqual(["a-drift", "b-drift"]);
  });
});

describe("applyRemediation", () => {
  test("dry-run applies nothing and leaves the file untouched", () => {
    writeDriftedPref("a-drift");
    const plan = planRemediation({ ...allFindings, driftedSlugs: ["a-drift"] }, { stepCap: 10 });
    const outcome = applyRemediation(vault, plan, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      dryRun: true,
    });
    expect(outcome.dryRun).toBe(true);
    expect(outcome.applied.map((s) => s.target)).toEqual(["a-drift"]);
    // still drifted - no write happened
    const pref = parsePreference(brainDirs(vault).preferences + "/pref-a-drift.md");
    expect(pref.content_hash).not.toBe(computeContentHash(pref.principle, pref.scope));
  });

  test("re-stamps a drifted content hash and skips needs-review steps", () => {
    writeDriftedPref("a-drift");
    const plan = planRemediation({ ...allFindings, driftedSlugs: ["a-drift"] }, { stepCap: 10 });
    const outcome = applyRemediation(vault, plan, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      dryRun: false,
    });
    expect(outcome.applied.map((s) => s.code)).toEqual(["content-hash-drift"]);
    expect(outcome.skipped.every((s) => s.classification === "needs-review")).toBe(true);
    const pref = parsePreference(brainDirs(vault).preferences + "/pref-a-drift.md");
    expect(pref.content_hash).toBe(computeContentHash(pref.principle, pref.scope));
    expect(pref.principle).toBe("always write tests first in production code");
  });

  test("a rule that is not confirmed keeps its stamp, also when a step names it", () => {
    writeDriftedPref("settled");
    writeDriftedPref("tentative", BRAIN_PREFERENCE_STATUS.unconfirmed);
    const path = join(brainDirs(vault).preferences, "pref-tentative.md");
    const before = readFileSync(path, "utf8");
    expect(before).toContain("_content_hash");
    const plan = planRemediation(
      {
        driftedSlugs: ["settled", "tentative"],
        contradictions: [],
        staleClaims: [],
        conceptGaps: [],
      },
      { stepCap: 10 },
    );
    const out = applyRemediation(vault, plan, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      dryRun: false,
    });
    expect(out.applied.map((s) => s.target)).toEqual(["settled"]);
    expect(out.skipped.map((s) => s.target)).toEqual(["tentative"]);
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  test("the step cap bounds how many auto-safe steps are applied", () => {
    writeDriftedPref("a-drift");
    writeDriftedPref("b-drift");
    const plan = planRemediation(
      {
        driftedSlugs: ["a-drift", "b-drift"],
        contradictions: [],
        staleClaims: [],
        conceptGaps: [],
      },
      { stepCap: 1 },
    );
    const outcome = applyRemediation(vault, plan, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      dryRun: false,
    });
    expect(outcome.applied.length).toBe(1);
    expect(outcome.applied[0]!.target).toBe("a-drift");
    expect(outcome.skipped.map((s) => s.target)).toContain("b-drift");
  });
});

describe("harden-permissions (D2)", () => {
  // POSIX modes are meaningless on Windows; the migration is skipped
  // there, so its assertions only run on POSIX hosts.
  const posix = process.platform !== "win32";

  test("collects Brain/ files wider than 0o600 and dirs wider than 0o700", () => {
    if (!posix) return;
    const dirs = brainDirs(vault);
    const wideFile = join(dirs.preferences, "wide.md");
    writeFileSync(wideFile, "x", "utf8");
    chmodSync(wideFile, 0o644);
    const tightFile = join(dirs.preferences, "tight.md");
    writeFileSync(tightFile, "y", "utf8");
    chmodSync(tightFile, 0o600);
    chmodSync(dirs.preferences, 0o755);

    const findings = collectWidePermissions(vault, { platform: "linux" });
    const paths = findings.map((f) => f.path);
    expect(paths).toContain("Brain/preferences/wide.md");
    expect(paths).toContain("Brain/preferences");
    // An already-tight file produces no finding (idempotence precondition).
    expect(paths).not.toContain("Brain/preferences/tight.md");
    const wide = findings.find((f) => f.path === "Brain/preferences/wide.md")!;
    expect(wide.isDir).toBe(false);
    const dirFinding = findings.find((f) => f.path === "Brain/preferences")!;
    expect(dirFinding.isDir).toBe(true);
  });

  test("plans wide permissions as auto-safe steps and apply chmods them", () => {
    if (!posix) return;
    const dirs = brainDirs(vault);
    const wideFile = join(dirs.preferences, "wide.md");
    writeFileSync(wideFile, "x", "utf8");
    chmodSync(wideFile, 0o646);

    const plan = planRemediation(
      {
        ...allFindings,
        driftedSlugs: [],
        widePermissions: collectWidePermissions(vault, { platform: "linux" }),
      },
      { stepCap: 10 },
    );
    const permStep = plan.steps.find((s) => s.action === "harden-permissions");
    expect(permStep).toBeDefined();
    expect(permStep!.classification).toBe("auto-safe");

    const outcome = applyRemediation(vault, plan, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      dryRun: false,
    });
    expect(outcome.applied.some((s) => s.action === "harden-permissions")).toBe(true);
    expect(statSync(wideFile).mode & 0o777).toBe(0o600);
  });

  test("dry-run lists the chmod without touching the file", () => {
    if (!posix) return;
    const dirs = brainDirs(vault);
    const wideFile = join(dirs.preferences, "wide.md");
    writeFileSync(wideFile, "x", "utf8");
    chmodSync(wideFile, 0o644);

    const plan = planRemediation(
      {
        driftedSlugs: [],
        contradictions: [],
        staleClaims: [],
        conceptGaps: [],
        widePermissions: collectWidePermissions(vault, { platform: "linux" }),
      },
      { stepCap: 10 },
    );
    const outcome = applyRemediation(vault, plan, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      dryRun: true,
    });
    expect(outcome.applied.some((s) => s.action === "harden-permissions")).toBe(true);
    // File is untouched under dry-run.
    expect(statSync(wideFile).mode & 0o777).toBe(0o644);
  });

  for (const [place, inside] of [
    ["outside the vault", false],
    ["in the vault beside Brain", true],
  ] as const) {
    test.skipIf(process.platform === "win32")(
      `a link put in place of a planned entry is not followed: target ${place}`,
      () => {
        const elsewhere = inside
          ? join(vault, "notes")
          : mkdtempSync(join(tmpdir(), "o2b-remediation-out-"));
        const mode = (path: string) => (statSync(path).mode & 0o777).toString(8);
        try {
          const folder = join(brainDirs(vault).brain, "shared-folder");
          const file = join(brainDirs(vault).brain, "shared.md");
          const page = join(elsewhere, "page.md");
          for (const path of [folder, elsewhere]) {
            mkdirSync(path, { recursive: true });
            chmodSync(path, 0o755);
          }
          for (const path of [file, page, join(folder, "page.md")]) {
            writeFileSync(path, "text\n");
            chmodSync(path, 0o644);
          }
          const plan = planRemediation(
            {
              driftedSlugs: [],
              contradictions: [],
              staleClaims: [],
              conceptGaps: [],
              widePermissions: collectWidePermissions(vault),
            },
            { stepCap: 100 },
          );
          const targets = ["Brain/shared-folder", "Brain/shared.md", "Brain/shared-folder/page.md"];
          expect(plan.steps.map((s) => s.target)).toEqual(expect.arrayContaining(targets));

          rmSync(folder, { recursive: true });
          rmSync(file);
          symlinkSync(elsewhere, folder);
          symlinkSync(page, file);
          const out = applyRemediation(vault, plan, {
            policy: testRulePolicy,
            platformDirsEnv: processDirsEnv(),
            dryRun: false,
          });
          expect([mode(elsewhere), mode(page)]).toEqual(["755", "644"]);
          expect(out.applied.map((s) => s.target).filter((t) => targets.includes(t))).toEqual([]);
        } finally {
          if (existsSync(elsewhere)) chmodSync(elsewhere, 0o755);
          if (!inside) rmSync(elsewhere, { recursive: true, force: true });
        }
      },
    );
  }

  test("a folder replaced by a link after the plan: its target keeps its mode", () => {
    if (!posix) return;
    const { preferences } = brainDirs(vault);
    const outside = mkdtempSync(join(tmpdir(), "o2b-remediation-outside-"));
    try {
      writeFileSync(join(preferences, "wide.md"), "x", "utf8");
      chmodSync(join(preferences, "wide.md"), 0o644);
      const plan = planRemediation(
        {
          ...allFindings,
          driftedSlugs: [],
          widePermissions: collectWidePermissions(vault, { platform: "linux" }),
        },
        { stepCap: 10 },
      );
      renameSync(preferences, `${preferences}.moved`);
      for (const folder of [outside, join(vault, "own-notes")]) {
        mkdirSync(folder, { recursive: true });
        const file = join(folder, "wide.md");
        writeFileSync(file, "x", "utf8");
        chmodSync(file, 0o644);
        symlinkSync(folder, preferences);
        const outcome = applyRemediation(vault, plan, {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          dryRun: false,
        });
        expect(statSync(file).mode & 0o777).toBe(0o644);
        expect(outcome.skipped.map((s) => s.target)).toContain("Brain/preferences/wide.md");
        rmSync(preferences);
      }
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("re-running after a chmod is idempotent (no new findings)", () => {
    if (!posix) return;
    const dirs = brainDirs(vault);
    const wideFile = join(dirs.preferences, "wide.md");
    writeFileSync(wideFile, "x", "utf8");
    chmodSync(wideFile, 0o644);

    const plan = planRemediation(
      {
        driftedSlugs: [],
        contradictions: [],
        staleClaims: [],
        conceptGaps: [],
        widePermissions: collectWidePermissions(vault, { platform: "linux" }),
      },
      { stepCap: 10 },
    );
    applyRemediation(vault, plan, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      dryRun: false,
    });
    // The second collection sees a hardened tree.
    const second = collectWidePermissions(vault, { platform: "linux" });
    expect(second.some((f) => f.path === "Brain/preferences/wide.md")).toBe(false);
  });

  test("windows is skipped cleanly with an explicit logged reason", () => {
    const logged: string[] = [];
    const findings = collectWidePermissions(vault, {
      platform: "win32",
      log: (m) => logged.push(m),
    });
    expect(findings).toEqual([]);
    expect(logged.length).toBe(1);
    expect(logged[0]).toMatch(/win32/i);
  });
});

test("a page left as it is is a skipped step that says why", () => {
  writeDriftedPref("a-drift");
  const page = join(brainDirs(vault).preferences, "pref-a-drift.md");
  appendFileSync(page, Buffer.from([0xe9, 0x0a]));
  const before = readFileSync(page);
  const findings = {
    driftedSlugs: ["a-drift"],
    contradictions: [],
    staleClaims: [],
    conceptGaps: [],
  };
  // The preview says the same as the run.
  for (const dryRun of [true, false]) {
    const outcome = applyRemediation(vault, planRemediation(findings, { stepCap: 10 }), {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      dryRun,
    });
    expect(outcome.applied).toEqual([]);
    expect(outcome.skipped.map((s) => s.detail)).toEqual([
      expect.stringContaining("left as it is: the page is not valid UTF-8"),
    ]);
    expect(readFileSync(page)).toEqual(before);
  }
});

test("a lock whose target the caller cannot name is refused, not taken for a held lock", () => {
  writeDriftedPref("locked");
  const plan = planRemediation(
    { driftedSlugs: ["locked"], contradictions: [], staleClaims: [], conceptGaps: [] },
    { stepCap: 5 },
  );
  const run = (error: Error) =>
    applyRemediation(vault, plan, {
      policy: {
        ...testRulePolicy,
        preferenceLockTarget: () => {
          throw error;
        },
      },
      dryRun: false,
      platformDirsEnv: processDirsEnv(),
    });
  expect(() => run(new MissingOperationError("no lock target"))).toThrow("no lock target");
  // Any other failure of the lock leaves the step for a later run.
  expect(run(new Error("held")).skipped.map((step) => step.target)).toEqual(["locked"]);
});
