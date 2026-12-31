/**
 * The read of the board after a session. A failure of it must never look
 * like a board without a notice.
 */
import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { readBoard } from "../../benchmarks/lib/board.ts";
import { plainPlace, type RunResult } from "../../benchmarks/lib/place.ts";
import { runSessions } from "../../benchmarks/lib/sessions.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { partsWith, planFor, standIn } from "./paid-run.ts";

const makeTemp = tempDirs();

const answer = (value: unknown, code = 0): RunResult => ({
  code,
  stdout: typeof value === "string" ? value : JSON.stringify(value),
  stderr: "",
});
const item = (number: number) =>
  answer({
    status: "ok",
    items: [
      {
        id: `id-${number}`,
        token: `hr${number}`,
        kind: "notice",
        state: "open",
        summary: `Outcome ${number}`,
        details: null,
      },
    ],
  });
const END = answer({ status: "refused", reason: "unknown-number", message: "no item" }, 1);
const refusal = (reason: string) => answer({ status: "refused", reason, message: "later" }, 1);

/** Answers with `answers` in turn and keeps the tokens it was asked for. */
function reader(answers: readonly RunResult[]) {
  const asked: string[] = [];
  const show = async (token: string): Promise<RunResult> => {
    asked.push(token);
    const next = answers[asked.length - 1];
    if (next === undefined) throw new Error("asked too often");
    return next;
  };
  return { asked, read: () => readBoard(show, [{ name: "harbor", letters: "hr" }], 0) };
}

describe("the listing of a board", () => {
  test("ends at the answer that a number is unknown", async () => {
    const { asked, read } = reader([item(1), item(2), END]);
    expect((await read()).map(({ token, project, summary }) => [token, project, summary])).toEqual([
      ["hr1", "harbor", "Outcome 1"],
      ["hr2", "harbor", "Outcome 2"],
    ]);
    expect(asked).toEqual(["hr1", "hr2", "hr3"]);
  });

  test("an empty board is one whose first number is unknown", async () => {
    expect(await reader([END]).read()).toEqual([]);
  });

  for (const [name, failure] of [
    ["another refusal", refusal("not-on-store")],
    ["an answer that is no JSON", answer("Segmentation fault", 139)],
    ["no answer", answer("", 1)],
  ] as const) {
    test(`${name} is tried again`, async () => {
      const { asked, read } = reader([failure, failure, failure, item(1), END]);
      expect(await read()).toHaveLength(1);
      expect(asked).toEqual(["hr1", "hr1", "hr1", "hr1", "hr2"]);
    });

    test(`${name}, again and again, is an error and no empty board`, async () => {
      const { read } = reader([item(1), failure, failure, failure, failure]);
      await expect(read()).rejects.toThrow(/the board cannot be read at hr2/);
    });
  }
});

test("a session whose board cannot be read has no verdict and is run again", async () => {
  const outside = makeTemp("o2b-benchmark-parts-");
  const { host, requests } = standIn(undefined, {
    isolation: {
      unavailable: () => null,
      enter: (folder, build) => {
        const place = plainPlace(folder, build);
        const store = join(folder, "vault/.open-second-brain-store/shared/events/d");
        return {
          ...place,
          run: async (argv) => {
            if (argv.includes("show")) return answer("broken", 1);
            throw new Error(`unexpected ${argv.join(" ")} in ${store}`);
          },
        };
      },
    },
  });
  const parts = await partsWith(outside, host);
  const seeded = parts.scenarios.get("S1")!;
  const prepare = async (place: { readonly outside: string }) => {
    const folder = join(place.outside, "vault/.open-second-brain-store/shared/events/d");
    await Bun.write(
      join(folder, "2026-01.jsonl"),
      `${JSON.stringify({ hlc: "1.0", kind: "pulse-project", body: { name: "harbor", letters: "hr" } })}\n`,
    );
    return {};
  };
  const build = makeTemp("o2b-benchmark-build-");
  writeFileSync(join(build, "package.json"), "{}");
  const scenario = { ...seeded, part: { ...seeded.part, seed: { name: "board", prepare } } };
  const plan = planFor(parts, makeTemp("o2b-benchmark-work-"), build);
  const { lines, left } = await runSessions(
    { ...parts, scenarios: new Map([["S1", scenario]]) },
    { ...plan, arms: plan.arms.slice(0, 1) },
    { env: {}, pause: 0 },
  );
  expect(requests).toHaveLength(3);
  expect(left).toBe(1);
  for (const line of lines) {
    expect(line).toMatchObject({ verdict: "none" });
    expect(JSON.stringify(line)).toContain("the board cannot be read at hr1");
  }
});
