/**
 * The view writer role is looked at again under the lock of the render: a
 * role that moved while this pass waited for the lock stops it, and no
 * page is written by a machine that no longer holds the role.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";

import { PULSE_VIEW_OPERATIONS } from "../../../src/core/maintenance/pulse-operations.ts";
import { runViewPass, type ViewPassOptions } from "../../../src/core/view/render.ts";
import { claimViewWriter, requestViewWriter } from "../../helpers/view-writer.ts";
import { makeMachines, type Machines } from "./fixtures/machines.ts";
import { VIEW_RULES, VIEW_TOPICS } from "../../helpers/view-ports.ts";

const NOW = Date.UTC(2026, 10, 6, 12, 0, 0);
const agent = "view-test";
let clock = NOW;
const now = () => clock;

let m: Machines;
beforeEach(() => {
  clock = NOW;
  m = makeMachines(["dev-a", "dev-b"]);
});
afterEach(() => m.cleanup());

const pagesOf = (device: string): string[] =>
  existsSync(m.view(device)) ? readdirSync(m.view(device)).toSorted() : [];

/**
 * The options of a pass on `dev-a` that runs `afterFirstLook` between its
 * first look at the role and its lock: a pass reads its clock option again
 * for each catch-up, so the second read of it comes after the first
 * catch-up of the writer records was folded.
 */
function options(afterFirstLook: () => void): ViewPassOptions {
  let reads = 0;
  return {
    pulse: PULSE_VIEW_OPERATIONS,
    rules: VIEW_RULES,
    topics: VIEW_TOPICS,
    target: m.view("dev-a"),
    vault: null,
    agent,
    get now() {
      reads += 1;
      if (reads === 2) afterFirstLook();
      return now;
    },
  };
}

/** `dev-a` holds a settled claim and has rendered nothing yet. */
function settledWriter() {
  const a = m.open("dev-a");
  claimViewWriter(a, { agent, now });
  clock += 1000;
  expect(
    runViewPass(
      a,
      options(() => {}),
    ).status,
  ).toBe("waiting-for-claim");
  clock += 1000;
  return a;
}

describe("the role under the lock of the render", () => {
  test("a pass whose role stays writes its pages", () => {
    const a = settledWriter();
    let looked = false;
    const report = runViewPass(
      a,
      options(() => {
        looked = true;
      }),
    );
    expect(looked).toBe(true);
    expect(report.status).toBe("rendered");
    expect(pagesOf("dev-a")).toContain("about-me.md");
  });

  test("a role that moves before the lock stops the pass, and no page is written", () => {
    const a = settledWriter();
    const report = runViewPass(
      a,
      options(() => {
        m.deliver("dev-a", "dev-b");
        const taken = requestViewWriter(m.open("dev-b"), {
          agent,
          force: true,
          now: () => clock + 1,
        });
        expect(taken.status).toBe("forced");
        m.deliver("dev-b", "dev-a");
      }),
    );
    expect(report).toEqual({ status: "not-writer", writer: "dev-b" });
    expect(pagesOf("dev-a")).toEqual([]);
  });
});
