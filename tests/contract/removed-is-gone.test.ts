/**
 * What is reported as removed is gone. A recursive removal of Bun 1.4 stops
 * without an error at an entry another process removed first and leaves the
 * rest of the folder. The removals a person is told about, or a later step
 * relies on, look at the folder, repeat, and fail by name when it stays.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { join } from "node:path";

import { removeLauncherFolder } from "../../src/cli/launcher-entries.ts";
import { planUninstall } from "../../src/cli/uninstall.ts";
import { removeTreeSync } from "../../src/core/fs-atomic.ts";
import { removeBoardHtml } from "../../src/core/store/partition-leave.ts";
import {
  BOARD_HTML_REL,
  BOARD_HTML_STAGE_REL,
  BOARD_HTML_STAMP_REL,
} from "../../src/core/store/store-paths.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
let dir: string;

beforeEach(() => {
  dir = mkTemp("o2b-removed-is-gone-");
});

/** The folder `at` with three files below it. */
function filled(at: string): string {
  fs.mkdirSync(join(at, "below"), { recursive: true });
  for (const name of ["one", "two", "below/three"]) fs.writeFileSync(join(at, name), "x");
  return at;
}

let restore = (): void => {};
afterEach(() => restore());

/** The first `times` recursive removals take one file, report nothing and leave the rest. */
function removalsStopEarly(times: number): () => number {
  const { rmSync, existsSync, unlinkSync } = fs;
  let stopped = 0;
  const spy = spyOn(fs, "rmSync").mockImplementation((path, options) => {
    if (options?.recursive !== true || stopped >= times) return rmSync(path, options);
    stopped += 1;
    const one = join(String(path), "one");
    if (existsSync(one)) unlinkSync(one);
  });
  restore = () => {
    spy.mockRestore();
    restore = () => {};
  };
  return () => stopped;
}

describe("a removal that stopped early is repeated", () => {
  test("by the uninstall, for the configuration folder it names as removed", () => {
    const folder = filled(join(dir, "open-second-brain"));
    fs.writeFileSync(join(folder, "config.yaml"), "agent_name: '@a'\n");
    const stopped = removalsStopEarly(1);
    const plan = planUninstall({ configPath: join(folder, "config.yaml"), applyLocal: true });
    expect(stopped()).toBe(1);
    expect(plan.removedPaths).toEqual([folder]);
    expect(fs.existsSync(folder)).toBe(false);
  });

  test("by the removal of the launcher folder", () => {
    const folder = filled(join(dir, "launcher"));
    removalsStopEarly(1);
    removeLauncherFolder(folder);
    expect(fs.existsSync(folder)).toBe(false);
  });

  test("by the leave of the private part, for the staged board pages", () => {
    const stage = filled(join(dir, BOARD_HTML_STAGE_REL));
    removalsStopEarly(1);
    removeBoardHtml(dir);
    expect(fs.existsSync(stage)).toBe(false);
  });
});

test("a configuration folder that stays is an error of the uninstall, never removed", () => {
  const folder = filled(join(dir, "open-second-brain"));
  fs.writeFileSync(join(folder, "config.yaml"), "agent_name: '@a'\n");
  removalsStopEarly(Number.POSITIVE_INFINITY);
  const plan = planUninstall({ configPath: join(folder, "config.yaml"), applyLocal: true });
  expect(plan.removedPaths).toEqual([]);
  expect(plan.errors).toEqual([[folder, expect.stringContaining(folder)]]);
});

test("the private board page goes also when its staging folder stays", () => {
  const stage = filled(join(dir, BOARD_HTML_STAGE_REL));
  for (const rel of [BOARD_HTML_REL, BOARD_HTML_STAMP_REL]) {
    fs.mkdirSync(join(dir, rel, ".."), { recursive: true });
    fs.writeFileSync(join(dir, rel), "x");
  }
  removalsStopEarly(Number.POSITIVE_INFINITY);
  expect(() => removeBoardHtml(dir)).toThrow(stage);
  expect(fs.existsSync(join(dir, BOARD_HTML_REL))).toBe(false);
  expect(fs.existsSync(join(dir, BOARD_HTML_STAMP_REL))).toBe(false);
});

describe("removeTreeSync", () => {
  test("keeps the error it cleans up after, and adds its own as a second line", () => {
    const folder = filled(join(dir, "folder"));
    class Refused extends Error {}
    const after = new Refused("the disk is full");
    let clock = 0;
    const seams = { now: () => clock, sleep: (ms: number) => void (clock += ms) };
    removeTreeSync(folder, { ...seams, remove: () => {}, after });
    expect(after).toBeInstanceOf(Refused);
    expect(after.message).toStartWith(`the disk is full\n${folder} was not removed whole`);
    const kept = new Refused("the disk is full");
    removeTreeSync(folder, { after: kept });
    expect(kept.message).toBe("the disk is full");
    expect(fs.existsSync(folder)).toBe(false);
  });

  /** A clock that moves only while the removal waits. */
  function clock() {
    let at = 0;
    return { now: () => at, sleep: (ms: number) => void (at += ms) };
  }

  test("removes a folder at once and takes an absent one as removed", () => {
    const folder = filled(join(dir, "folder"));
    const time = clock();
    removeTreeSync(folder, time);
    removeTreeSync(folder, time);
    expect({ there: fs.existsSync(folder), waited: time.now() }).toEqual({
      there: false,
      waited: 0,
    });
  });

  test("repeats a removal refused because the folder is not empty", () => {
    const folder = filled(join(dir, "folder"));
    let attempts = 0;
    removeTreeSync(folder, {
      ...clock(),
      remove: (path) => {
        attempts += 1;
        if (attempts < 3) throw Object.assign(new Error("not empty"), { code: "ENOTEMPTY" });
        fs.rmSync(path, { recursive: true });
      },
    });
    expect({ attempts, there: fs.existsSync(folder) }).toEqual({ attempts: 3, there: false });
  });

  test("names the folder that stays, and stops after its time", () => {
    const folder = filled(join(dir, "folder"));
    const time = clock();
    expect(() => removeTreeSync(folder, { ...time, remove: () => {} })).toThrow(
      `${folder} was not removed whole`,
    );
    expect(time.now()).toBeLessThanOrEqual(2_000);
  });

  test("passes any other refusal on at once", () => {
    const folder = filled(join(dir, "folder"));
    const time = clock();
    const refusal = Object.assign(new Error("refused"), { code: "EACCES" });
    const remove = (): void => {
      throw refusal;
    };
    expect(() => removeTreeSync(folder, { ...time, remove, platform: "linux" })).toThrow(refusal);
    expect(time.now()).toBe(0);
  });

  test("on Windows repeats a removal while another process holds an entry, and then passes the refusal on", () => {
    for (const code of ["EPERM", "EACCES", "EBUSY"]) {
      const folder = filled(join(dir, "folder"));
      const refusal = Object.assign(new Error("held"), { code });
      let attempts = 0;
      removeTreeSync(folder, {
        ...clock(),
        platform: "win32",
        remove: (path) => {
          attempts += 1;
          if (attempts < 3) throw refusal;
          fs.rmSync(path, { recursive: true });
        },
      });
      expect({ attempts, there: fs.existsSync(folder) }).toEqual({ attempts: 3, there: false });

      filled(folder);
      const time = clock();
      const remove = (): void => {
        throw refusal;
      };
      expect(() => removeTreeSync(folder, { ...time, platform: "win32", remove })).toThrow(refusal);
      expect(time.now()).toBeGreaterThan(1_000);
      expect(time.now()).toBeLessThanOrEqual(2_000);
    }
  });

  test("on Windows looks again when the look at the folder is refused", () => {
    const folder = filled(join(dir, "folder"));
    const real = fs.lstatSync;
    let looks = 0;
    const spy = spyOn(fs, "lstatSync").mockImplementation(((...args: Parameters<typeof real>) => {
      if (args[0] === folder && (looks += 1) === 1) {
        throw Object.assign(new Error("being removed"), { code: "EPERM" });
      }
      return real(...args);
    }) as typeof real);
    try {
      removeTreeSync(folder, {
        ...clock(),
        platform: "win32",
        remove: (path) => fs.rmSync(path, { recursive: true, force: true }),
      });
    } finally {
      spy.mockRestore();
    }
    expect({ looks, there: fs.existsSync(folder) }).toEqual({ looks: 2, there: false });
  });

  test("removes a link and leaves what it names", () => {
    const folder = filled(join(dir, "folder"));
    const link = join(dir, "link");
    fs.symlinkSync(folder, link, "junction");
    removeTreeSync(link);
    expect(fs.readdirSync(dir)).toEqual(["folder"]);
    expect(fs.readdirSync(folder).toSorted()).toEqual(["below", "one", "two"]);
  });

  test("removes a folder another process adds to and takes from", async () => {
    const writer = join(dir, "writer.ts");
    fs.writeFileSync(
      writer,
      `import { mkdirSync, rmdirSync, writeFileSync } from "node:fs";
const [folder, ready] = process.argv.slice(2);
const until = Date.now() + 300;
for (let count = 1; Date.now() < until; count += 1) {
  try { mkdirSync(folder + "/" + count); } catch { break; }
  try { rmdirSync(folder + "/" + (count - 1)); } catch {}
  if (count === 20) writeFileSync(ready, "");
}
`,
    );
    for (let round = 0; round < 4; round += 1) {
      const folder = join(dir, `folder-${round}`);
      const ready = join(dir, `ready-${round}`);
      fs.mkdirSync(folder);
      const child = Bun.spawn([process.execPath, writer, folder, ready]);
      // oxlint-disable-next-line no-await-in-loop -- one writer at a time
      while (!fs.existsSync(ready)) await Bun.sleep(2);
      try {
        removeTreeSync(folder);
        expect(fs.existsSync(folder)).toBe(false);
      } finally {
        // oxlint-disable-next-line no-await-in-loop -- one writer at a time
        await child.exited;
      }
    }
  });
});
