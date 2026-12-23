/**
 * What the runtime promises about the caller it works for and about a host
 * it describes, through its door. The promises of a started program are held
 * elsewhere and are not repeated here:
 *
 * - arguments arrive unchanged and without a shell, and a program that cannot
 *   start is reported as not started: `tests/core/process/run-program.test.ts`;
 * - a deadline ends everything the program started:
 *   `tests/core/process/run-program.test.ts` and
 *   `tests/core/runtime/custom-task-host.test.ts`.
 */
import { expect, test } from "bun:test";

import {
  callerCwd,
  callerEnv,
  connectionFrom,
  RUNTIME_FACTS,
  runInConnection,
  TOOL_CEILING_KIND,
} from "../../src/core/runtime/index.ts";

const KEY = "O2B_TEST_RUNTIME_PROMISE";

test("two connections at once each keep their own folder and environment", async () => {
  const seen = (id: string) =>
    runInConnection(connectionFrom(id, { [KEY]: id }, `/folder-${id}`), async () => {
      const answers: string[] = [];
      for (let turn = 0; turn < 3; turn += 1) {
        // The two take turns, so each reads after the other has run.
        // eslint-disable-next-line no-await-in-loop
        await new Promise<void>((next) => setImmediate(next));
        answers.push(`${callerEnv()[KEY]} ${callerCwd()}`);
      }
      return answers;
    });
  const [first, second] = await Promise.all([seen("a"), seen("b")]);
  expect(first).toEqual(Array.from({ length: 3 }, () => "a /folder-a"));
  expect(second).toEqual(Array.from({ length: 3 }, () => "b /folder-b"));
  expect(callerEnv()[KEY]).toBeUndefined();
  expect(callerCwd()).toBe(process.cwd());
});

test("a limit a host does not publish is unknown, with the reason, and never unlimited", () => {
  const ceilings = Object.values(RUNTIME_FACTS).map((facts) => facts.toolCeiling);
  const unknown = ceilings.filter(({ kind }) => kind === TOOL_CEILING_KIND.unknown);
  expect(unknown.length).toBeGreaterThan(0);
  for (const ceiling of unknown) {
    expect(Object.keys(ceiling).toSorted()).toEqual(["kind", "reason"]);
    expect((ceiling as { reason: string }).reason).not.toBe("");
  }
  expect(ceilings.map(({ kind }) => kind)).not.toContain(TOOL_CEILING_KIND.unbounded);
});
