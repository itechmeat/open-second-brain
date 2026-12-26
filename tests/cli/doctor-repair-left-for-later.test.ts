/**
 * `o2b brain doctor --repair --apply` on pages another process holds: the
 * fix the preview showed is named as left for a later run, in the text and
 * in the JSON, with the exit code of any run that repairs less than it
 * planned, and the next run makes it. A fix whose write fails is named as
 * failed, the others are made, and the command fails.
 */

import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { acquireLogLock } from "../../src/core/brain/log.ts";
import { acquireLockSync } from "../../src/core/brain/sync-lockfile.ts";
import { preferencePath } from "../../src/core/brain/paths.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { preferencePage } from "../helpers/private-entry-pair.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";

// Each case runs the command several times; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { bootstrapBrain } = await openInstall().brain();

const DEAD = "sig-never-written";
const TARGETS = [
  "Brain/log/dream-runs/run-cut.jsonl",
  `Brain/preferences/pref-tabs.md::_evidenced_by::${DEAD}`,
];

let base: string;
let vault: string;
let pages: ReadonlyArray<string>;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "o2b-doctor-left-"));
  vault = join(base, "vault");
  mkdirSync(vault);
  writeFileSync(join(base, "config.yaml"), `vault: ${vault}\n`);
  bootstrapBrain(vault);
  const runs = join(vault, "Brain", "log", "dream-runs");
  mkdirSync(runs, { recursive: true });
  const run = join(runs, "run-cut.jsonl");
  writeFileSync(
    run,
    `${JSON.stringify({ phase: "started", at: "2026-07-18T00:00:00.000Z", run_id: "run-cut" })}\n`,
  );
  writeFileSync(
    preferencePath(vault, "tabs"),
    preferencePage("pref-tabs").replace(
      "tags: []",
      `tags: []
_evidenced_by: ["[[${DEAD}]]"]`,
    ),
  );
  pages = [run, preferencePath(vault, "tabs")];
});

afterEach(() => rmSync(base, { recursive: true, force: true }));

const repair = (...args: string[]) =>
  runCli(["brain", "doctor", "--vault", vault, "--repair", ...args], {
    env: { OPEN_SECOND_BRAIN_CONFIG: join(base, "config.yaml") },
  });

test("a fix whose page is in use is named as left for a later run, which makes it", async () => {
  const before = pages.map((page) => readFileSync(page, "utf8"));
  const locks = pages.map((page) => acquireLockSync(page));
  try {
    const preview = JSON.parse((await repair("--json")).stdout);
    expect(preview.applied.map((f: { target: string }) => f.target)).toEqual(TARGETS);
    expect(preview.leftForLater).toBeUndefined();

    const json = await repair("--apply", "--yes", "--json");
    expect(json.returncode).toBe(0);
    const outcome = JSON.parse(json.stdout);
    expect(outcome.applied).toEqual([]);
    expect(outcome.consent).toBe("unchanged");
    expect(outcome.leftForLater.map((f: { target: string }) => f.target)).toEqual(TARGETS);
    for (const left of outcome.leftForLater) expect(left.reason).toContain("in use");

    const text = await repair("--apply", "--yes");
    expect(text.returncode).toBe(0);
    expect(text.stdout).not.toContain("nothing to fix");
    expect(text.stdout.match(/^\[left for a later run\] /gm)).toHaveLength(2);
    expect(text.stdout).toContain(DEAD);
    expect(text.stdout).toContain("2 left for a later run");
    expect(pages.map((page) => readFileSync(page, "utf8"))).toEqual(before);
  } finally {
    for (const lock of locks) lock.release();
  }

  const later = JSON.parse((await repair("--apply", "--yes", "--json")).stdout);
  expect(later.applied.map((f: { target: string }) => f.target)).toEqual(TARGETS);
  expect(later.leftForLater).toBeUndefined();
  for (const page of pages) expect(existsSync(`${page}.lock`)).toBe(false);
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "a fix whose write fails makes the command fail after the others are made",
  async () => {
    const run = pages[0]!;
    chmodSync(run, 0o400);
    const json = await repair("--apply", "--yes", "--json");
    expect(json.returncode).toBe(1);
    const outcome = JSON.parse(json.stdout);
    expect(outcome.applied.map((f: { target: string }) => f.target)).toEqual([TARGETS[1]]);
    expect(outcome.leftForLater).toHaveLength(1);
    expect(outcome.leftForLater[0]).toMatchObject({ target: TARGETS[0], failed: true });

    const text = await repair("--apply", "--yes");
    expect(text.returncode).toBe(1);
    expect(text.stdout).toContain("[failed, left for a later run] ");
    expect(text.stderr).toContain("repair failed in part: 0 fixed");
    expect(text.stdout).not.toContain("repair complete");

    chmodSync(run, 0o600);
    const later = await repair("--apply", "--yes", "--json");
    expect(later.returncode).toBe(0);
    expect(JSON.parse(later.stdout).applied.map((f: { target: string }) => f.target)).toEqual([
      TARGETS[0],
    ]);
  },
);

/** The log entries of the repairs that the day files hold. */
const logged = (ending: string): number => {
  const log = join(vault, "Brain", "log");
  return readdirSync(log)
    .filter((name) => name.endsWith(ending))
    .map((name) => readFileSync(join(log, name), "utf8").split("doctor-repair").length - 1)
    .reduce((sum, n) => sum + n, 0);
};

test("a log another process holds loses no fix: each is made, listed and named as not logged", async () => {
  const release = acquireLogLock(join(vault, "Brain", "log"));
  let json: Awaited<ReturnType<typeof repair>>;
  try {
    json = await repair("--apply", "--yes", "--json");
  } finally {
    release();
  }
  expect(json.returncode).toBe(0);
  const outcome = JSON.parse(json.stdout);
  expect(outcome.applied.map((f: { target: string }) => f.target)).toEqual(TARGETS);
  for (const fix of outcome.applied) {
    expect(fix.logError).toStartWith("the log has no entry of it: log lock busy");
    expect(fix.logPath).toBeUndefined();
  }
  expect(outcome.leftForLater).toBeUndefined();
  expect(readFileSync(pages[1]!, "utf8")).not.toContain(DEAD);
  expect(logged(".jsonl")).toBe(0);
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "a day page that takes no line is named, and the log entry stands",
  async () => {
    const day = (await repair("--apply", "--yes", "--json")).stdout;
    const page = JSON.parse(day).applied[0].logPath as string;
    expect(page).toEndWith(".md");
    const before = logged(".jsonl");
    writeFileSync(
      preferencePath(vault, "tabs"),
      preferencePage("pref-tabs").replace("tags: []", `tags: []\n_evidenced_by: ["[[${DEAD}]]"]`),
    );
    chmodSync(page, 0o400);
    const json = await repair("--apply", "--yes", "--json");
    chmodSync(page, 0o600);
    const [fix] = JSON.parse(json.stdout).applied;
    expect(fix.target).toBe(TARGETS[1]);
    expect(fix.logError).toStartWith(
      "the log has its entry, the Markdown page of the day has not: ",
    );
    expect(logged(".jsonl")).toBe(before + 1);
  },
);
