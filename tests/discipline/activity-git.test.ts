import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { execSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { gitActivity } from "../../src/core/discipline/activity-git.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { HELD_AT_MOST_MS, heldByUnanswering } from "../helpers/unanswering-program.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let repo: string;

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "o2b-disc-git-"));
  execSync("git init -q -b main", { cwd: repo });
  execSync("git config user.email t@t && git config user.name t", {
    cwd: repo,
  });
  writeFileSync(join(repo, "a.txt"), "hello\n");
  execSync("git add a.txt && git commit -q -m c1 --date=2026-05-17T10:00:00Z", {
    cwd: repo,
    env: { ...process.env, GIT_COMMITTER_DATE: "2026-05-17T10:00:00Z" },
  });
  writeFileSync(join(repo, "a.txt"), "hello\nworld\n");
  execSync("git add a.txt && git commit -q -m c2 --date=2026-05-17T20:00:00Z", {
    cwd: repo,
    env: { ...process.env, GIT_COMMITTER_DATE: "2026-05-17T20:00:00Z" },
  });
  writeFileSync(join(repo, "b.txt"), "x\n");
  execSync("git add b.txt && git commit -q -m c3 --date=2026-05-18T10:00:00Z", {
    cwd: repo,
    env: { ...process.env, GIT_COMMITTER_DATE: "2026-05-18T10:00:00Z" },
  });
});
afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe("gitActivity", () => {
  test("counts only commits inside the [start, end) UTC window", () => {
    const out = gitActivity(repo, {
      startUtc: new Date("2026-05-17T00:00:00Z"),
      endUtc: new Date("2026-05-18T00:00:00Z"),
    });
    expect(out?.commits).toBe(2);
    expect(out?.filesChanged).toBe(1);
    expect(out?.pathsChanged).toEqual(["a.txt"]);
    expect(out?.insertions).toBe(2); // 1 + 1
    expect(out?.deletions).toBe(0);
  });

  test("non-git path → null sentinel, no throw", () => {
    const empty = mkdtempSync(join(tmpdir(), "o2b-disc-nogit-"));
    const out = gitActivity(empty, {
      startUtc: new Date("2026-05-17T00:00:00Z"),
      endUtc: new Date("2026-05-18T00:00:00Z"),
    });
    expect(out).toBeNull();
    rmSync(empty, { recursive: true });
  });
});

test.skipIf(process.platform === "win32")(
  "git that does not answer holds a process that serves others for one stretch",
  () => {
    const bin = mkdtempSync(join(tmpdir(), "o2b-disc-held-"));
    try {
      const held = heldByUnanswering(bin, "git", () =>
        gitActivity(repo, {
          startUtc: new Date("2026-05-17T00:00:00Z"),
          endUtc: new Date("2026-05-18T00:00:00Z"),
        }),
      );
      expect(held.answer).toBeNull();
      expect(held.heldMs).toBeLessThan(HELD_AT_MOST_MS);
    } finally {
      rmSync(bin, { recursive: true });
    }
  },
  20_000,
);
