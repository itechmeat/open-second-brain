import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * Deterministic memory-graph repair lane (G1, t_6832aac6).
 *
 * Candidate edges order by identity strength; a confidence threshold and a
 * hard per-run write cap are named constants; dry-run is the default and
 * writes nothing; apply requires exact confirmation; inferred candidates are
 * opt-in; and an idempotent forward scan makes reruns after apply converge to
 * zero writes.
 */

import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  IDENTITY_STRENGTH,
  REPAIR_CONFIDENCE_THRESHOLD,
  REPAIR_CONFIRM_PHRASE,
  REPAIR_WRITE_CAP,
  RepairConfirmationError,
  runRepairLane,
  type RepairCandidate,
  type RepairDecision,
} from "../../../../src/core/brain/link-graph/repair-lane.ts";
import { makeStoreEnv } from "../../store/fixtures/store-env.ts";
import { switchDevice } from "../store-only/fixtures.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-repair-"));
  mkdirSync(join(vault, "Notes"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function writeNote(rel: string, title: string, body: string): void {
  const abs = join(vault, rel);
  mkdirSync(join(abs, ".."), { recursive: true });
  writeFileSync(
    abs,
    ["---", "kind: brain-note", `title: ${title}`, "---", "", body, ""].join("\n"),
    "utf8",
  );
}

function noteBody(rel: string): string {
  return readFileSync(join(vault, rel), "utf8");
}

function candidate(overrides: Partial<RepairCandidate>): RepairCandidate {
  return {
    source: "Notes/a.md",
    target: "Notes/b.md",
    strength: IDENTITY_STRENGTH.explicitReference,
    confidence: 0.9,
    reason: "test",
    ...overrides,
  };
}

describe("runRepairLane ordering and gating", () => {
  test("candidates are ordered by identity strength, strongest first", () => {
    writeNote("Notes/a.md", "A", "body");
    // The full ladder in one table, so the tier order has exactly one owner:
    // area_membership (t_23bd347d) slots between same_topic_evidence and
    // inferred rather than carrying a second ordering test.
    const candidates: RepairCandidate[] = [
      candidate({ target: "Notes/inf.md", strength: IDENTITY_STRENGTH.inferred }),
      candidate({ target: "Notes/area.md", strength: IDENTITY_STRENGTH.areaMembership }),
      candidate({ target: "Notes/topic.md", strength: IDENTITY_STRENGTH.sameTopicEvidence }),
      candidate({ target: "Notes/cont.md", strength: IDENTITY_STRENGTH.sessionContinuity }),
      candidate({ target: "Notes/exp.md", strength: IDENTITY_STRENGTH.explicitReference }),
    ];
    const report = runRepairLane(vault, candidates, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      includeInferred: true,
      configPath: defaultConfigPath(),
    });
    const order = report.decisions.map((d) => d.strength);
    expect(order).toEqual([
      IDENTITY_STRENGTH.explicitReference,
      IDENTITY_STRENGTH.sessionContinuity,
      IDENTITY_STRENGTH.sameTopicEvidence,
      IDENTITY_STRENGTH.areaMembership,
      IDENTITY_STRENGTH.inferred,
    ]);
  });

  test("a candidate below the confidence threshold is skipped with a reason", () => {
    writeNote("Notes/a.md", "A", "body");
    const report = runRepairLane(
      vault,
      [candidate({ confidence: REPAIR_CONFIDENCE_THRESHOLD - 0.01 })],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(report.decisions[0]!.action).toBe("skip-threshold");
    expect(report.written).toBe(0);
  });

  test("inferred candidates are skipped unless opted in", () => {
    writeNote("Notes/a.md", "A", "body");
    writeNote("Notes/b.md", "B", "body");
    const inferred = candidate({ strength: IDENTITY_STRENGTH.inferred });
    const off = runRepairLane(vault, [inferred], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(off.decisions[0]!.action).toBe("skip-inferred");
    const on = runRepairLane(vault, [inferred], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      includeInferred: true,
      configPath: defaultConfigPath(),
    });
    expect(on.decisions[0]!.action).toBe("write");
  });

  test("the per-run write cap bounds the number of writes", () => {
    writeNote("Notes/a.md", "A", "body");
    const many: RepairCandidate[] = [];
    for (let i = 0; i < REPAIR_WRITE_CAP + 5; i++) {
      writeNote(`Notes/t${i}.md`, `T${i}`, "body");
      many.push(candidate({ target: `Notes/t${i}.md` }));
    }
    const report = runRepairLane(vault, many, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      apply: true,
      confirm: REPAIR_CONFIRM_PHRASE,
      configPath: defaultConfigPath(),
    });
    expect(report.written).toBe(REPAIR_WRITE_CAP);
    expect(report.decisions.some((d) => d.action === "skip-cap")).toBe(true);
  });
});

describe("runRepairLane path and endpoint safety", () => {
  test("a candidate that escapes the vault yields a skip decision instead of throwing", () => {
    writeNote("Notes/a.md", "A", "body");
    writeNote("Notes/b.md", "B", "body");

    const targetEscape = runRepairLane(vault, [candidate({ target: "../evil.md" })], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      apply: true,
      confirm: REPAIR_CONFIRM_PHRASE,
      configPath: defaultConfigPath(),
    });
    expect(targetEscape.decisions[0]!.action).toBe("skip-unsafe-path");
    expect(targetEscape.written).toBe(0);

    const sourceEscape = runRepairLane(vault, [candidate({ source: "../evil.md" })], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      apply: true,
      confirm: REPAIR_CONFIRM_PHRASE,
      configPath: defaultConfigPath(),
    });
    expect(sourceEscape.decisions[0]!.action).toBe("skip-unsafe-path");
    expect(sourceEscape.written).toBe(0);
  });

  test("a candidate whose endpoint has no canonical key is refused, never written twice", () => {
    writeNote("Notes/a.md", "A", "body");
    // A file named ".md" has no canonical endpoint key, so an edge to it cannot
    // be deduped or tracked for idempotence. Refuse it rather than re-append it
    // on every run.
    writeNote("Notes/.md", "Blank", "body");
    const cand = candidate({ target: "Notes/.md" });

    const first = runRepairLane(vault, [cand], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      apply: true,
      confirm: REPAIR_CONFIRM_PHRASE,
      configPath: defaultConfigPath(),
    });
    expect(first.decisions[0]!.action).toBe("skip-null-endpoint-key");
    expect(first.written).toBe(0);
    expect(noteBody("Notes/a.md")).not.toContain("[[");

    const second = runRepairLane(vault, [cand], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      apply: true,
      confirm: REPAIR_CONFIRM_PHRASE,
      configPath: defaultConfigPath(),
    });
    expect(second.decisions[0]!.action).toBe("skip-null-endpoint-key");
    expect(second.written).toBe(0);
  });
});

describe("runRepairLane dry-run vs apply", () => {
  test("dry-run is the default and writes nothing to disk", () => {
    writeNote("Notes/a.md", "A", "body");
    writeNote("Notes/b.md", "B", "body");
    const before = noteBody("Notes/a.md");
    const report = runRepairLane(vault, [candidate({})], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    });
    expect(report.mode).toBe("dry-run");
    expect(report.decisions[0]!.action).toBe("write");
    expect(noteBody("Notes/a.md")).toBe(before);
  });

  test("apply requires the exact confirmation phrase", () => {
    writeNote("Notes/a.md", "A", "body");
    writeNote("Notes/b.md", "B", "body");
    expect(() =>
      runRepairLane(vault, [candidate({})], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        apply: true,
        confirm: "wrong",
        configPath: defaultConfigPath(),
      }),
    ).toThrow(RepairConfirmationError);
    // Nothing was written on the refused apply.
    expect(noteBody("Notes/a.md")).not.toContain("[[");
  });

  test("apply writes the edge and a rerun converges to zero writes (idempotent)", () => {
    writeNote("Notes/a.md", "A", "body");
    writeNote("Notes/b.md", "B", "body");
    const first = runRepairLane(vault, [candidate({})], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      apply: true,
      confirm: REPAIR_CONFIRM_PHRASE,
      configPath: defaultConfigPath(),
    });
    expect(first.mode).toBe("apply");
    expect(first.written).toBe(1);
    expect(noteBody("Notes/a.md")).toContain("Notes/b.md");

    const second = runRepairLane(vault, [candidate({})], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      apply: true,
      confirm: REPAIR_CONFIRM_PHRASE,
      configPath: defaultConfigPath(),
    });
    expect(second.written).toBe(0);
    expect(second.decisions[0]!.action).toBe("skip-existing");
  });
});

describe("runRepairLane areaMembership tier (t_23bd347d)", () => {
  test("an area_membership candidate passes the confidence threshold at full confidence", () => {
    writeNote("Notes/a.md", "A", "body");
    writeNote("Notes/b.md", "B", "body");
    const report = runRepairLane(
      vault,
      [candidate({ strength: IDENTITY_STRENGTH.areaMembership, confidence: 1 })],
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
    expect(report.decisions[0]!.action).toBe("write");
  });
});

/**
 * The ride-along contract for EVERY refusal action the upstream collectors
 * stage today, asserted table-driven over all of them: the inbox-drain hub
 * selection (t_23bd347d) stages skip-no-hub / skip-ambiguous-hub with an
 * empty target, the corpus collector stages skip-ambiguous - and the lane
 * owns ONE contract over the lot. Hub actions get no second, special-cased
 * test: they are rows in the same table, with their production fixture
 * shapes (area_membership strength, target "").
 */
describe("runRepairLane collected refusals", () => {
  const noHub: RepairDecision = {
    ...candidate({ source: "captured/x.md", target: "", reason: "no hub page in scope bucket" }),
    action: "skip-no-hub",
  };
  const ambiguousHub: RepairDecision = {
    ...candidate({
      source: "captured/y.md",
      target: "",
      reason: "2 hub pages in scope bucket (unscoped): a.md, b.md",
    }),
    action: "skip-ambiguous-hub",
  };
  const ambiguous: RepairDecision = {
    ...candidate({ source: "Notes/src.md", target: "Notes/x.md", reason: "ambiguous: Alpha" }),
    action: "skip-ambiguous",
  };
  const allRefusals: RepairDecision[] = [noHub, ambiguousHub, ambiguous];

  test("every refusal action rides verbatim, never re-decided, never counted as writes", () => {
    writeNote("Notes/a.md", "A", "body");
    writeNote("Notes/b.md", "B", "body");
    const report = runRepairLane(vault, [candidate({})], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      collectedRefusals: allRefusals,
      configPath: defaultConfigPath(),
    });
    // Refusals ride AHEAD of the lane's own decisions: the strongest refusal,
    // not the lane's same-strength write, opens the report.
    expect(report.decisions[0]).toEqual(ambiguous);
    for (const refusal of allRefusals) {
      expect(report.decisions).toContainEqual(refusal);
      expect(report.decisions.filter((d) => d.action === refusal.action)).toHaveLength(1);
    }
    expect(report.written).toBe(1);
  });

  test("no refusal action consumes the write cap", () => {
    writeNote("Notes/a.md", "A", "body");
    writeNote("Notes/b.md", "B", "body");
    const report = runRepairLane(vault, [candidate({})], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      writeCap: 1,
      collectedRefusals: allRefusals,
      configPath: defaultConfigPath(),
    });
    // Refusals sort ahead of the candidate: had ANY action been charged to
    // the cap, the write would not have happened.
    expect(report.written).toBe(1);
  });

  test("refusals are ordered by the candidate order, deterministically", () => {
    const second: RepairDecision = {
      ...candidate({ source: "Notes/z.md", target: "Notes/x.md", reason: "ambiguous: Alpha" }),
      action: "skip-ambiguous",
    };
    const first: RepairDecision = {
      ...candidate({ source: "Notes/a.md", target: "Notes/x.md", reason: "ambiguous: Alpha" }),
      action: "skip-ambiguous",
    };
    const report = runRepairLane(vault, [], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      collectedRefusals: [second, first],
      configPath: defaultConfigPath(),
    });
    expect(report.decisions.map((d) => d.source)).toEqual(["Notes/a.md", "Notes/z.md"]);
    expect(report.written).toBe(0);
  });
});

describe("runRepairLane and the rest of the source page", () => {
  const run = (apply: boolean) =>
    runRepairLane(vault, [candidate({})], {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      apply,
      confirm: REPAIR_CONFIRM_PHRASE,
      configPath: defaultConfigPath(),
    });

  test("an edge keeps every other byte and the line ends of the page", () => {
    writeNote("Notes/b.md", "B", "body");
    const page = "---\n# mine\nplace:\n  city: Lyon\n---\nText.\n".replaceAll("\n", "\r\n");
    writeFileSync(join(vault, "Notes", "a.md"), page);
    expect(run(true).written).toBe(1);
    const text = noteBody("Notes/a.md");
    expect(text.startsWith(page.trimEnd())).toBe(true);
    expect(text).toContain("[[Notes/b.md]]\r\n");
    expect(text.replaceAll("\r\n", "")).not.toContain("\n");
  });

  test("a page that cannot take the edge is told by the dry run as by the apply", () => {
    writeNote("Notes/b.md", "B", "body");
    const page = Buffer.from("---\ntitle: A\n---\nCaf\xe9\n", "latin1");
    writeFileSync(join(vault, "Notes", "a.md"), page);
    for (const apply of [false, true]) {
      const report = run(apply);
      expect(report.decisions.map((d) => d.action)).toEqual(["skip-unsafe"]);
      expect(report.written).toBe(0);
    }
    expect(readFileSync(join(vault, "Notes", "a.md"))).toEqual(page);
  });
});

describe("a target that is private", () => {
  const apply = { apply: true, confirm: REPAIR_CONFIRM_PHRASE } as const;
  const run = (candidates: ReadonlyArray<RepairCandidate>, opts = {}) =>
    runRepairLane(vault, candidates, {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
      ...opts,
    });
  const mark = (rel: string, line = "visibility: private"): void => {
    const abs = join(vault, rel);
    writeFileSync(abs, readFileSync(abs, "utf8").replace("---\n", `---\n${line}\n`));
  };

  test.each(["visibility: private", '"visibility": private'])(
    "is not named on an open page, whatever proposed the edge: %s",
    (line) => {
      writeNote("Notes/a.md", "A", "body");
      writeNote("Notes/b.md", "B", "body");
      mark("Notes/b.md", line);
      const before = noteBody("Notes/a.md");
      const candidates = Object.values(IDENTITY_STRENGTH).map((strength) =>
        candidate({ strength }),
      );
      for (const opts of [{}, apply]) {
        const report = run(candidates, { ...opts, includeInferred: true });
        expect(new Set(report.decisions.map((d) => d.action))).toEqual(
          new Set(["skip-private-target"]),
        );
        expect(report.written).toBe(0);
      }
      expect(noteBody("Notes/a.md")).toBe(before);
    },
  );

  test("is linked from a page that is private as well", () => {
    writeNote("Notes/a.md", "A", "body");
    writeNote("Notes/b.md", "B", "body");
    mark("Notes/a.md");
    mark("Notes/b.md");
    expect(run([candidate({})], apply).written).toBe(1);
    expect(noteBody("Notes/a.md")).toContain("[[Notes/b.md]]");
  });

  test("is not named on a store-only machine either", () => {
    const env = makeStoreEnv("o2b-repair-store-", { dualWrite: false });
    try {
      switchDevice(env.storeRoot);
      mkdirSync(join(env.vault, "Notes"), { recursive: true });
      const open = join(env.vault, "Notes", "a.md");
      writeFileSync(open, "# A\n");
      writeFileSync(join(env.vault, "Notes", "b.md"), "---\nvisibility: private\n---\nB\n");
      const report = runRepairLane(env.vault, [candidate({})], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
        ...apply,
      });
      expect(report.decisions.map((d) => d.action)).toEqual(["skip-private-target"]);
      expect(readFileSync(open, "utf8")).toBe("# A\n");
    } finally {
      env.cleanup();
    }
  });

  test("that the open page names already is an edge that exists", () => {
    writeNote("Notes/a.md", "A", "see [[Notes/b]]");
    writeNote("Notes/b.md", "B", "body");
    mark("Notes/b.md");
    expect(run([candidate({})]).decisions.map((d) => d.action)).toEqual(["skip-existing"]);
  });
});
