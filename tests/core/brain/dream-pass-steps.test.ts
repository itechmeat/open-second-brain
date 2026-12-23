import { TEST_BOARD } from "../../helpers/board-dream.ts";
import { testTopicStep } from "../../helpers/topic-operations.ts";
import { testPlace } from "../../helpers/dream-place.ts";
import { testDreamOperations } from "../../helpers/dream-operations.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The dream pass takes its board, topic and view steps as a host-supplied
 * list: the steps run in the list's order, a step that throws ends the
 * pass with its error and no later step runs (as the nested steps did
 * before the hand-over), and a live pass refuses before writing when the
 * host record is absent.
 */
import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { testDreamHost } from "../../helpers/dream-host.ts";
import { VIEW_PASS_HOST } from "../../../src/core/maintenance/pulse-operations.ts";
import { afterEach, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { dream } from "../../../src/core/dream/dream.ts";
import { applyDreamBundle } from "../../../src/core/dream/dream-stage.ts";
import {
  DreamHostMissingError,
  type DreamHost,
  type DreamOptions,
} from "../../../src/core/dream/dream-types.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { dreamPassHost } from "../../../src/core/upkeep/maintenance/dream-pass-steps.ts";
import { collectBetweenSteps } from "../../../src/core/runtime/collect-garbage.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import * as queuePass from "../../../src/core/dream/queue/pass.ts";
import { atomicWriteFileSync } from "../../../src/core/fs-atomic.ts";
import { dreamEnv, onDay, ownDream } from "../board/fixtures/dream.ts";
import { TRANSITION_IMPORT } from "../../helpers/store-migration-operations.ts";
import { DREAM_GROUPS } from "../../helpers/view-ports.ts";
import { VIEW_BOARD, VIEW_PULSE } from "../../helpers/pulse-operations.ts";

let vault: string;
let configHome: string;
let configPath: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-dream-steps-vault-"));
  configHome = mkdtempSync(join(tmpdir(), "o2b-dream-steps-cfg-"));
  configPath = join(configHome, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\n`);
  bootstrapBrain(vault, { configPath });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  rmSync(configHome, { recursive: true, force: true });
});

describe("the dream pass step list", () => {
  test("the production list is topic, board and view, in that order", () => {
    expect(
      dreamPassHost(
        TEST_BOARD,
        VIEW_PULSE,
        VIEW_BOARD,
        VIEW_PASS_HOST,
        null,
        DREAM_GROUPS,
        testTopicStep,
        collectBetweenSteps,
        TRANSITION_IMPORT,
      ).passSteps.map((step) => step.name),
    ).toEqual(["topics", "board", "view"]);
  });

  test("runs the supplied steps in order, each on the summary of the one before", () => {
    const order: string[] = [];
    const host = testDreamHost({
      passSteps: [
        {
          name: "first",
          run: ({ summary }) => {
            order.push("first");
            return {
              ...summary,
              warnings: [...summary.warnings, { code: "first-step", message: "ran first" }],
            };
          },
        },
        {
          name: "last",
          run: ({ summary }) => {
            order.push("last");
            return {
              ...summary,
              warnings: [
                ...summary.warnings,
                {
                  code: "last-step",
                  message: summary.warnings.some((w) => w.code === "first-step")
                    ? "saw first"
                    : "lost first",
                },
              ],
            };
          },
        },
      ],
      healEnrichment: () => ({ scanned: 0, enriched: 0, pages: [] }),
    });
    const summary = dream(
      vault,
      {
        operations: testDreamOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        now: new Date("2026-05-14T20:00:00Z"),
        place: testPlace(configPath),
      },
      host,
    );
    expect(order).toEqual(["first", "last"]);
    expect(summary.warnings.find((w) => w.code === "last-step")?.message).toBe("saw first");
  });

  test("a failing step ends the pass with its error and no later step runs", () => {
    const order: string[] = [];
    const host = testDreamHost({
      passSteps: [
        {
          name: "first",
          run: ({ summary }) => {
            order.push("first");
            return summary;
          },
        },
        {
          name: "failing",
          run: () => {
            order.push("failing");
            throw new Error("the step failed");
          },
        },
        {
          name: "last",
          run: ({ summary }) => {
            order.push("last");
            return summary;
          },
        },
      ],
      healEnrichment: () => ({ scanned: 0, enriched: 0, pages: [] }),
    });
    expect(() =>
      dream(
        vault,
        {
          operations: testDreamOperations,
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          now: new Date("2026-05-14T20:00:00Z"),
          place: testPlace(configPath),
        },
        host,
      ),
    ).toThrow("the step failed");
    expect(order).toEqual(["first", "failing"]);
  });

  test("a live pass without its host record refuses before any write", () => {
    expect(() =>
      dream(vault, {
        operations: testDreamOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        now: new Date("2026-05-14T20:00:00Z"),
        place: testPlace(configPath),
      }),
    ).toThrow(DreamHostMissingError);
  });

  test("a staged apply without its host record refuses before the owner check", () => {
    expect(() =>
      applyDreamBundle(vault, "no-such-run", {
        operations: testDreamOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        now: new Date("2026-05-14T20:00:00Z"),
        place: testPlace(configPath),
      }),
    ).toThrow(DreamHostMissingError);
  });
});

describe("the apply of accepted answers at the top of a live owner pass", () => {
  const healEnrichment: DreamHost["healEnrichment"] = () => ({
    scanned: 0,
    enriched: 0,
    pages: [],
  });

  /** The reads each apply of the queue's accepted answers got in an owned live pass with `passSteps`. */
  function appliesOf(
    passSteps: DreamHost["passSteps"],
    boardReads?: DreamOptions["boardReads"],
  ): Array<DreamOptions["boardReads"]> {
    const d = dreamEnv("o2b-dream-steps-apply-", { switched: true });
    const apply = spyOn(queuePass, "applyAtPassStart");
    try {
      ownDream(d.e);
      dream(
        d.e.vault,
        {
          operations: testDreamOperations,
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          now: onDay(31),
          place: testPlace(defaultConfigPath()),
          ...(boardReads !== undefined ? { boardReads } : {}),
        },
        testDreamHost({ passSteps, healEnrichment }),
      );
      return apply.mock.calls.map(([, reads]) => reads);
    } finally {
      apply.mockRestore();
      d.e.cleanup();
      setSystemTime();
    }
  }

  test("applies them once, whatever the steps", () => {
    const step = (name: string): DreamHost["passSteps"][number] => ({
      name,
      run: ({ summary }) => summary,
    });
    expect(appliesOf([])).toEqual([undefined]);
    expect(appliesOf([step("first"), step("second")])).toEqual([undefined]);
  });

  test("hands them the reads made before the pass", () => {
    const reads = { storeId: "store-a", admitted: 0, withheld: 0, sessions: new Map() };
    const [handed, ...more] = appliesOf([], reads);
    expect(handed).toBe(reads);
    expect(more).toEqual([]);
  });

  test("a missing operation is refused by name and is no warning of the pass", () => {
    const pass = {
      get queue(): never {
        throw new MissingOperationError("the queue needs a member");
      },
      produced: 0,
      applied: 0,
      abstained: 0,
      warnings: [],
    };
    expect(() => queuePass.applyAtPassStart(pass, undefined)).toThrow(MissingOperationError);
    expect(() => queuePass.withModelWork({ warnings: [] } as never, pass)).toThrow(
      MissingOperationError,
    );
    expect(pass.warnings).toEqual([]);
  });
});
