/**
 * The opener starts programs (task-board WP18, task 18.2; design D11.4;
 * spec board-show "Openers run without a shell", "An opened program keeps
 * running"; lead brief of WP18, part B points 1 and 3). Its own file: it
 * starts programs. Every program here is a fake launcher script in the
 * temp dir; no browser and no Obsidian is ever started, and every process
 * a test leaves is ended by its exact pid in `finally`.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { obsidianLink } from "../../../src/core/board/obsidian.ts";
import { OPENER_DEADLINE_MS, openerProgram, openTarget } from "../../../src/core/board/opener.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";

const roots: string[] = [];
const pids: number[] = [];
afterEach(() => {
  for (const pid of pids.splice(0)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function temp(): string {
  const root = mkdtempSync(join(tmpdir(), "o2b-opener-"));
  roots.push(root);
  return root;
}

/** A fake launcher `name` in `dir` running `body` (POSIX sh); each argument it got is in `<dir>/<name>.args`. */
function fake(
  dir: string,
  name: string,
  body = "exit 0",
): { path: string; args: () => string[] | null } {
  const path = join(dir, name);
  const record = `${path}.args`;
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\0' "$@" > '${record}'\n${body}\n`);
  chmodSync(path, 0o755);
  return {
    path,
    args: () => (existsSync(record) ? readFileSync(record, "utf8").split("\0").slice(0, -1) : null),
  };
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("the program an opener starts (D11.4)", () => {
  test("board_open_command: the program resolved to an absolute path, its arguments as given, the target as one argument", () => {
    const dir = temp();
    const bin = join(dir, "bin");
    mkdirSync(bin);
    const launcher = fake(bin, "fake-open");
    const program = openerProgram(
      { kind: "command", argv: ["fake-open", "--new-window", "{target}"] },
      process.platform,
      { PATH: bin },
    );
    expect(program).toEqual({ argv: ["fake-open", "--new-window", "{target}"] });
    if (IS_WINDOWS) return;
    expect(
      openTarget(program!, "/home/user/board.html", {
        runtimePath: process.execPath,
        env: { PATH: bin },
      }),
    ).toEqual({
      result: "opened",
      program: launcher.path,
    });
    expect(launcher.args()).toEqual(["--new-window", "/home/user/board.html"]);
  });

  test("none starts nothing; macOS uses /usr/bin/open, Windows rundll32 from %SystemRoot%\\System32, other systems xdg-open found on PATH", () => {
    expect(openerProgram({ kind: "none" }, "linux", {})).toBeNull();
    expect(openerProgram({ kind: "unset" }, "darwin", {})).toEqual({
      argv: ["/usr/bin/open", "{target}"],
    });
    expect(openerProgram({ kind: "unset" }, "win32", { SystemRoot: "D:\\Fake" })).toEqual({
      argv: ["D:\\Fake\\System32\\rundll32.exe", "url.dll,FileProtocolHandler", "{target}"],
    });
    expect(openerProgram({ kind: "unset" }, "linux", {})).toEqual({
      argv: ["xdg-open", "{target}"],
    });
  });

  test.skipIf(IS_WINDOWS)(
    "xdg-open is the fake on the test's PATH, started with the target as its one argument",
    () => {
      const bin = temp();
      const xdg = fake(bin, "xdg-open");
      const program = openerProgram({ kind: "unset" }, "linux", { PATH: bin })!;
      expect(
        openTarget(program, "/tmp/a page.html", {
          runtimePath: process.execPath,
          env: { PATH: bin },
        }),
      ).toEqual({
        result: "opened",
        program: xdg.path,
      });
      expect(xdg.args()).toEqual(["/tmp/a page.html"]);
    },
  );
});

describe("no shell: the target reaches the program as one unchanged argument (brief point 1)", () => {
  test.skipIf(IS_WINDOWS)(
    "an Obsidian link holding & and a path holding a space, quotes, ;, $(...), &, a newline and --flag",
    () => {
      const dir = temp();
      const launcher = fake(dir, "launcher");
      const marker = join(dir, "marker");
      const vault = join(dir, `My "vault"; $(touch ${marker}) & more`, "--flag\nnext");
      const page = join(vault, "board.md");
      const targets = [obsidianLink(join(dir, "a & b", "board.md")), page, `${page} --flag`];
      for (const target of targets) {
        const program = { argv: [launcher.path, "{target}"] };
        expect(
          openTarget(program, target, { runtimePath: process.execPath, env: {} }),
        ).toMatchObject({ result: "opened" });
        expect(launcher.args()).toEqual([target]);
      }
      expect(targets[0]).toContain("%26");
      expect(existsSync(marker)).toBe(false);
    },
  );

  test.skipIf(IS_WINDOWS)(
    "the placeholder inside a longer argument: the target replaces it there and the argument stays one",
    () => {
      const dir = temp();
      const launcher = fake(dir, "launcher");
      openTarget({ argv: [launcher.path, "--url={target}", "--x"] }, "a b;c", {
        runtimePath: process.execPath,
        env: {},
      });
      expect(launcher.args()).toEqual(["--url=a b;c", "--x"]);
    },
  );
});

describe("what an opener answers (D11.4)", () => {
  test.each(["launcher.cmd", "launcher.bat", "LAUNCHER.CMD"])(
    "a %s command is refused as shell-launcher and nothing runs",
    (name) => {
      const dir = temp();
      const launcher = fake(dir, name);
      expect(
        openTarget({ argv: [launcher.path, "{target}"] }, "/tmp/x.html", {
          runtimePath: process.execPath,
          env: {},
        }),
      ).toEqual({
        result: "opener-failed",
        program: launcher.path,
        reason: "shell-launcher",
      });
      expect(launcher.args()).toBeNull();
    },
  );

  test("a missing program is opener-failed with not-found, by path and by name", () => {
    const dir = temp();
    expect(
      openTarget({ argv: [join(dir, "absent"), "{target}"] }, "/tmp/x", {
        runtimePath: process.execPath,
        env: {},
      }),
    ).toEqual({
      result: "opener-failed",
      program: join(dir, "absent"),
      reason: "not-found",
    });
    expect(
      openTarget({ argv: ["no-such-opener", "{target}"] }, "/tmp/x", {
        runtimePath: process.execPath,
        env: { PATH: dir },
      }),
    ).toEqual({
      result: "opener-failed",
      program: "no-such-opener",
      reason: "not-found",
    });
  });

  test.skipIf(IS_WINDOWS)("a non-zero exit is opener-failed with the status", () => {
    const launcher = fake(temp(), "launcher", "exit 3");
    expect(
      openTarget({ argv: [launcher.path, "{target}"] }, "/tmp/x", {
        runtimePath: process.execPath,
        env: {},
      }),
    ).toEqual({
      result: "opener-failed",
      program: launcher.path,
      reason: "exit status 3",
    });
  });

  test.skipIf(IS_WINDOWS)(
    "a launcher that starts a child sleeping thirty seconds and exits 0 is opened, and the child is alive after the launcher exited",
    () => {
      const dir = temp();
      const pidFile = join(dir, "child.pid");
      const launcher = fake(dir, "launcher", `sleep 30 &\necho $! > '${pidFile}'\nexit 0`);
      expect(
        openTarget({ argv: [launcher.path, "{target}"] }, "/tmp/x", {
          runtimePath: process.execPath,
          env: {},
        }),
      ).toEqual({
        result: "opened",
        program: launcher.path,
      });
      const child = Number(readFileSync(pidFile, "utf8").trim());
      pids.push(child);
      expect(alive(child)).toBe(true);
    },
  );

  test.skipIf(IS_WINDOWS)(
    "a program still running at the deadline is opened with still-running, the answer comes within the bound, and the program is still alive afterwards",
    () => {
      const dir = temp();
      const pidFile = join(dir, "self.pid");
      const launcher = fake(dir, "stays", `echo $$ > '${pidFile}'\nexec sleep 30`);
      const started = Date.now();
      const answer = openTarget({ argv: [launcher.path, "{target}"] }, "/tmp/x", {
        runtimePath: process.execPath,
        env: {},
        deadlineMs: 400,
      });
      const took = Date.now() - started;
      expect(answer).toEqual({ result: "opened", program: launcher.path, note: "still-running" });
      expect(took).toBeLessThan(400 + 5_000);
      const pid = Number(readFileSync(pidFile, "utf8").trim());
      pids.push(pid);
      expect(alive(pid)).toBe(true);
      expect(OPENER_DEADLINE_MS).toBe(10_000);
    },
  );
});
