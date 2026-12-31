/**
 * What a hook is given when its time is taken, and which of the hooks of
 * an occasion a person waits for. The hooks are made in the test.
 */
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { hookCases, prepareTranscript, timeHooks } from "../../benchmarks/lib/hook-cases.ts";
import { makeFolders, plainPlace, type Place } from "../../benchmarks/lib/place.ts";
import { runtimeOfPayload } from "../../hooks/lib/detect.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { REPO_ROOT } from "./variant-build.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const work = mkdtempSync(join(tmpdir(), "o2b-hook-cases-"));
afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 5 }));

/** A build whose hooks keep what they are given; the last of an event is started beside it. */
function buildOf(hooks: Readonly<Record<string, readonly [name: string, body: string][]>>) {
  const root = mkdtempSync(join(work, "build-"));
  const declared = Object.entries(hooks).map(([event, all]) => [
    event,
    [
      {
        hooks: all.map(([name, body]) => ({
          command: `cat >> "$HOME/${name}"; echo >> "$HOME/${name}"; ${body}; : exec o2b-hook ${name}`,
          ...(name.startsWith("later") ? { async: true } : {}),
        })),
      },
    ],
  ]);
  mkdirSync(join(root, "hooks"));
  writeFileSync(
    join(root, "hooks/hooks.json"),
    JSON.stringify({ hooks: Object.fromEntries(declared) }),
  );
  const outside = mkdtempSync(join(work, "place-"));
  makeFolders(outside);
  return plainPlace(outside, root);
}
const given = (place: Place, name: string): Record<string, unknown>[] =>
  readFileSync(join(place.outside, name), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
const caseOf = (name: string) => hookCases(REPO_ROOT).find((one) => one.name === name)!.payload;
// Each has a place of its own, and most of its time is a wait.
const posix = test.concurrent.skipIf(process.platform === "win32");

posix("nobody waits for a hook that runs in the background", async () => {
  const place = buildOf({
    Stop: [
      ["first", "true"],
      ["later", "sleep 0.2"],
    ],
  });
  prepareTranscript(place);
  const figures = await timeHooks(place, "stop", caseOf("stop"), { first: 1, repeated: 1 });
  const of = (name: string): number => figures.find((one) => one.name === name)!.value;
  expect(of("stop/later/first/median")).toBeGreaterThan(190);
  expect(of("stop/all/first/median")).toBe(of("stop/first/first/median"));
});

posix("each sample is a turn of its own, and the payload tells its host", async () => {
  const place = buildOf({ Stop: [["first", "true"]], PostToolUse: [["first", "true"]] });
  prepareTranscript(place);
  const counts = { first: 1, repeated: 1 };
  for (const name of ["stop", "after-write"]) {
    await timeHooks(place, name, caseOf(name), counts);
  }
  const all = given(place, "first");
  expect(new Set(all.map((one) => one["prompt_id"])).size).toBe(4);
  for (const one of all) {
    expect(runtimeOfPayload(one, {}, () => [])).toBe("claudecode");
    expect(existsSync(String(one["transcript_path"]))).toBe(true);
  }
  expect(all.filter((one) => "tool_name" in one && !("tool_use_id" in one))).toEqual([]);
});

posix("a hook that says a fault and ends well is a fault of the measurement", async () => {
  const place = buildOf({ Stop: [["first", "echo 'the ledger: broken' >&2"]] });
  prepareTranscript(place);
  const counts = { first: 1, repeated: 1 };
  await expect(timeHooks(place, "stop", caseOf("stop"), counts)).rejects.toThrow("the ledger");
});
