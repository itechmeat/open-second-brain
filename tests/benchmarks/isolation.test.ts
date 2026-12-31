/**
 * The place of a live session. What a session can see is asked of a real
 * process where the platform has namespaces; the command that makes them
 * is read everywhere.
 */
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { isolatedArguments, namespaces } from "../../benchmarks/lib/isolation.ts";
import type { SessionParts, SessionRequest } from "../../benchmarks/lib/parts.ts";
import { makeFolders, plainPlace, type Place } from "../../benchmarks/lib/place.ts";
import { runSessions } from "../../benchmarks/lib/sessions.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { describeIsolated, isolation } from "./isolated.ts";
import { partsWith, planFor, record, standIn } from "./paid-run.ts";

const makeTemp = tempDirs();

function buildFolder(): string {
  const build = makeTemp("o2b-benchmark-build-");
  writeFileSync(join(build, "package.json"), "{}");
  return build;
}

describe("the command of a place", () => {
  const args = isolatedArguments({
    outside: "/work/one",
    build: "/builds/one",
    mounts: [
      { from: "/logins/one", to: "/opt/login", write: true },
      { cover: "/opt/login/projects" },
    ],
  }).join(" ");

  test("shows the build read-only and the place itself writable", () => {
    expect(args).toContain("--ro-bind /builds/one /opt/build");
    expect(args).toContain("--bind /work/one /home/dev");
  });

  test("starts from an empty root and never binds the root or a home of the machine", () => {
    expect(args).toStartWith("--tmpfs / ");
    expect(args).not.toMatch(/bind \/ /);
    expect(args).not.toContain(` ${homedir()} `);
  });

  test("ends its processes with the runner", () => {
    expect(args).toContain("--die-with-parent");
    expect(args).toContain("--unshare-pid");
  });

  test("puts mounts of the host after its own, covers last", () => {
    expect(args.indexOf("--bind /logins/one /opt/login")).toBeGreaterThan(
      args.indexOf("--ro-bind /builds/one"),
    );
    expect(args.indexOf("--tmpfs /opt/login/projects")).toBeGreaterThan(
      args.indexOf("--bind /logins/one"),
    );
  });

  test("another platform says that it has no such place", () => {
    expect(namespaces("darwin").unavailable()).toContain("darwin");
    expect(namespaces("win32").unavailable()).toContain("win32");
  });
});

describeIsolated("what a process in the place sees", () => {
  let place: Place;
  let outside: string;
  let build: string;
  beforeAll(() => {
    outside = makeTemp("o2b-benchmark-place-");
    makeFolders(outside);
    build = buildFolder();
    place = isolation.enter(outside, build);
  });
  const shell = async (script: string) => place.run(["/bin/sh", "-c", script]);

  test("the home of the machine's user does not exist", async () => {
    const { stdout } = await shell(`ls -d '${homedir()}' 2>&1; ls /home; id -un`);
    expect(stdout).toContain("No such file");
    expect(stdout.trim().split("\n").slice(-2)).toEqual(["dev", "dev"]);
  });

  test("the files the place is made with are not shown in its home", async () => {
    expect((await shell("ls -A $HOME/.place")).stdout).toBe("");
    expect(existsSync(join(outside, ".place/passwd"))).toBe(true);
  });

  test("the build cannot be written, the home can", async () => {
    const written = await shell("echo x > /opt/build/package.json");
    expect(written.code).not.toBe(0);
    expect(written.stderr).toContain("Read-only");
    expect((await shell("echo x > $HOME/tmp/x && cat $HOME/tmp/x")).stdout).toBe("x\n");
    expect(readFileSync(join(outside, "tmp/x"), "utf8")).toBe("x\n");
  });

  test("no variable arrives that the run did not set", async () => {
    process.env["O2B_BENCHMARK_LEAK"] = "leaked";
    try {
      const { stdout } = await place.run(["/usr/bin/env"], { env: { GIVEN: "yes" } });
      const names = stdout.split("\n").map((line) => line.split("=")[0]!);
      expect(names).toContain("GIVEN");
      expect(names).not.toContain("O2B_BENCHMARK_LEAK");
      const own =
        /^(?:$|HOME|USER|LOGNAME|LANG|TERM|TZ|SHELL|PATH|PWD|TMPDIR|XDG_|OPEN_SECOND_BRAIN_(?:DREAM|PULSE_WATCH)_AUTO|O2B_REPAIRS_OFF|GIVEN)/;
      expect(names.filter((name) => !own.test(name))).toEqual([]);
    } finally {
      delete process.env["O2B_BENCHMARK_LEAK"];
    }
  });

  test("the Bun of the benchmark and the tools of the system are there", async () => {
    const { stdout } = await shell("bun --version && git --version && /bin/bash -c 'echo bash'");
    expect(stdout).toContain(Bun.version);
    expect(stdout).toContain("git version");
    expect(stdout).toContain("bash");
  });
});

/** A host in real places that writes a mark and tells which marks it finds. */
describeIsolated("two arms and two rounds", () => {
  test("share no file", async () => {
    const seen: string[] = [];
    const { host } = standIn(undefined, {
      isolation,
      session: async ({ place }: SessionRequest) => {
        const { stdout } = await place.run([
          "/bin/sh",
          "-c",
          "cat $HOME/marks 2>/dev/null; echo mark >> $HOME/marks; ls /tmp",
        ]);
        seen.push(stdout);
        return record();
      },
    });
    const parts = await partsWith(makeTemp("o2b-benchmark-parts-"), host);
    const work = makeTemp("o2b-benchmark-work-");
    const plan = planFor(parts, work, buildFolder(), { rounds: 2 });
    await runSessions(parts, plan, { env: {}, keep: true });
    expect(seen).toEqual(["", "", "", ""]);
  });
});

describe("a session with other parts than the run configured", () => {
  const expected: SessionParts = {
    servers: ["plugin:open-second-brain:writer"],
    plugins: ["open-second-brain"],
    instructions: [],
  };
  const cases: ReadonlyArray<readonly [string, Partial<SessionParts>, string]> = [
    [
      "a foreign server",
      { servers: ["plugin:open-second-brain:writer", "calendar"] },
      "foreign server calendar",
    ],
    ["a foreign plugin", { plugins: ["open-second-brain", "helper"] }, "foreign plugin helper"],
    ["an instruction file", { instructions: ["AGENTS.md"] }, "foreign instruction file AGENTS.md"],
    ["a server that is missing", { servers: [] }, "missing server plugin:open-second-brain:writer"],
  ];
  for (const [name, parts, fault] of cases) {
    test(`${name} leaves no verdict and is named`, async () => {
      const { host } = standIn(() => record({ expected, parts: { ...expected, ...parts } }));
      const all = await partsWith(makeTemp("o2b-benchmark-parts-"), host);
      const plan = planFor(all, makeTemp("o2b-benchmark-work-"), buildFolder());
      const { lines, left } = await runSessions(all, plan, { env: {} });
      expect(left).toBe(2);
      expect(lines[0]).toMatchObject({ verdict: "none", missed: [fault] });
      expect(lines.some((line) => line.dimension !== "quality")).toBe(false);
    });
  }

  test("the same parts give a verdict", async () => {
    const { host } = standIn(() => record({ expected, parts: expected }));
    const all = await partsWith(makeTemp("o2b-benchmark-parts-"), host);
    const plan = planFor(all, makeTemp("o2b-benchmark-work-"), buildFolder());
    const { lines } = await runSessions(all, plan, { env: {} });
    expect(lines[0]).toMatchObject({ verdict: "pass", missed: [] });
  });
});

test("a session's place is removed after it, and what was judged is kept without the account", async () => {
  const { host } = standIn(
    () => record({ turns: [{ trigger: "person", start: 0, end: 1, text: "ask ana@example.org" }] }),
    { redact: (text) => text.replaceAll("ana@example.org", "<account>") },
  );
  const parts = await partsWith(makeTemp("o2b-benchmark-parts-"), host);
  const work = makeTemp("o2b-benchmark-work-");
  mkdirSync(join(work, "facts"));
  await runSessions(parts, planFor(parts, work, buildFolder()), { env: {} });
  expect([
    ...new Bun.Glob("*").scanSync({ cwd: join(work, "sessions"), onlyFiles: false }),
  ]).toEqual([]);
  const kept = [...new Bun.Glob("*.json").scanSync(join(work, "facts"))];
  expect(kept).toHaveLength(2);
  const text = readFileSync(join(work, "facts", kept[0]!), "utf8");
  expect(text).toContain("ask <account>");
  expect(text).not.toContain("ana@example.org");
  expect(existsSync(join(work, "run.lock"))).toBe(false);
});

test("a place that is kept holds no name of the account either", async () => {
  const read: string[] = [];
  const { host } = standIn(undefined, {
    redact: (text) => {
      read.push(text);
      return text.replaceAll("ana@example.org", "<account>");
    },
    isolation: {
      unavailable: () => null,
      enter(outside, build) {
        // A file of the seed: large in a real one, and reading it holds up every other session.
        const file = join(outside, "tool");
        writeFileSync(file, "made before the session");
        utimesSync(file, new Date(0), new Date(0));
        return plainPlace(outside, build);
      },
    },
    session: async ({ place }: SessionRequest) => {
      mkdirSync(join(place.outside, ".claude/projects"), { recursive: true });
      writeFileSync(join(place.outside, ".claude/.claude.json"), '{"by":"ana@example.org"}');
      writeFileSync(join(place.outside, ".claude/projects/one.jsonl"), "to ana@example.org\n");
      return record();
    },
  });
  const parts = await partsWith(makeTemp("o2b-benchmark-parts-"), host);
  const work = makeTemp("o2b-benchmark-work-");
  await runSessions(parts, planFor(parts, work, buildFolder()), { env: {}, keep: true });
  const files = [
    ...new Bun.Glob("sessions/*/.claude/**").scanSync({ cwd: work, dot: true, onlyFiles: true }),
  ];
  expect(files).toHaveLength(4);
  for (const file of files) {
    expect(readFileSync(join(work, file), "utf8")).toContain("<account>");
    expect(readFileSync(join(work, file), "utf8")).not.toContain("ana@example.org");
  }
  expect(read).not.toContain("made before the session");
});
