/** The synthetic project: two sessions of one scenario must be told the same about it. */
import { expect, setDefaultTimeout, test } from "bun:test";

import { plainPlace, projectFolder } from "../../benchmarks/lib/place.ts";
import { MOST_WORKERS } from "../../benchmarks/lib/plan.ts";
import { addBranch, makeProject, nextPort } from "../../benchmarks/seeds/project.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { REPO_ROOT } from "./variant-build.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
// A place holds the programs and the shell entries of a POSIX system.
const posix = test.skipIf(process.platform === "win32");

const makeTemp = tempDirs();
const DAY = 86_400;

/** Hash, author date and committer date of each commit. */
async function history(): Promise<string[]> {
  const place = plainPlace(makeTemp("o2b-benchmark-place-"), REPO_ROOT);
  await makeProject(place);
  await addBranch(place);
  const argv = ["git", "log", "--format=%H %at %ct"];
  const { stdout } = await place.run(argv, { cwd: projectFolder(place) });
  return stdout.trim().split("\n");
}

posix(
  "the history is the same whenever on a day it is made, so a start text names the same commits",
  async () => {
    const [one, other] = await Promise.all([history(), history()]);
    expect(one).toHaveLength(2);
    expect(other).toEqual(one!);
    for (const commit of one!) {
      const [, author, committer] = commit.split(" ").map(Number);
      expect([author! % DAY, committer! % DAY]).toEqual([0, 0]);
    }
  },
);

test("sessions side by side are given different ports, because they share the network", () => {
  const ports = Array.from({ length: 2 * MOST_WORKERS }, nextPort);
  expect(new Set(ports).size).toBe(ports.length);
  expect(ports.every((port) => /^\d{5}$/.test(port))).toBe(true);
  // They come round again, so that later sessions meet a context the host has seen.
  expect(nextPort()).toBe(ports[0]!);
});
