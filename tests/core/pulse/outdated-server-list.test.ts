/**
 * The outdated servers the pulse page names, so the owner can tell which
 * session to restart: a check of the marks gives, beside its count, one
 * row per counted server with the host, the project, the working folder,
 * the process id, the versions and the start; a mark of an earlier
 * release, which holds none of those facts, takes them from the process
 * table. Names only: never a path, a command line or a session id.
 */

import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { closeSync, mkdirSync, openSync, readSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import {
  namedServerFacts,
  NO_SERVER_FACTS,
  serverFolderName,
  serverHostName,
  serverProjectName,
  type OutdatedServerFacts,
  type PulseUser,
} from "../../../src/core/pulse/outdated-facts.ts";
import {
  countOutdatedServers,
  OUTDATED_MARK_FORMAT,
  OUTDATED_SERVERS_NAMED_MAX,
  outdatedServersDir,
  writeOutdatedServerMark,
  type OutdatedServerMark,
} from "../../../src/core/pulse/outdated-marks.ts";
import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import {
  ownAccount,
  processStartIdentity,
  readProcessFacts,
  type ProcessFactsOptions,
} from "../../../src/core/runtime/process-identity.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { linkProject } from "../../helpers/link-project.ts";

const mkTemp = tempDirs();
const children: Array<ReturnType<typeof Bun.spawn>> = [];
afterEach(async () => {
  for (const child of children.splice(0)) {
    child.kill();
    // oxlint-disable-next-line no-await-in-loop -- each child is reaped before the next test
    await child.exited;
  }
});

/** The user of home folder `home`, under the account this test runs as. */
const userAt = (home: string): PulseUser => ({ home, account: ownAccount() });

/** What the page names of process `pid`: the raw facts of the process table, named for a user. */
const processServerFacts = (
  pid: number,
  recorded: string,
  { home, ...options }: ProcessFactsOptions & { readonly home: string },
): OutdatedServerFacts =>
  namedServerFacts(readProcessFacts(pid, recorded, options), userAt(home), PULSE_HOST_FACTS);

const NOW = Date.parse("2026-12-01T12:00:00.000Z");

function storeState(): { readonly deviceStateDir: string } {
  return { deviceStateDir: mkTemp("o2b-outdated-list-") };
}

/** A child process that lives until the test ends it, in folder `cwd` when given. */
function liveChild(cwd?: string): number {
  const child = Bun.spawn(
    Bun.which("sleep") !== null && process.platform !== "win32"
      ? ["sleep", "600"]
      : [process.execPath, "-e", "setInterval(() => {}, 1000)"],
    { stdout: "ignore", stderr: "ignore", ...(cwd !== undefined ? { cwd } : {}) },
  );
  children.push(child);
  return child.pid;
}

/** A mark of 2.6.2 or earlier: the six fields and none of the facts. */
function oldMark(pid: number, over: Partial<OutdatedServerMark> = {}): OutdatedServerMark {
  return {
    format: OUTDATED_MARK_FORMAT,
    pid,
    started: processStartIdentity(pid),
    running: "2.6.1",
    installed: "2.6.2",
    at: "2026-12-01T11:00:00.000Z",
    ...over,
  };
}

/** A mark of this release: the six fields and the facts. */
function newMark(pid: number, over: Partial<OutdatedServerMark> = {}): OutdatedServerMark {
  return oldMark(pid, {
    client: "claude-code",
    project: "open-second-brain",
    folder: "osb-wt-banner",
    server_started: "2026-12-01T09:30:00.000Z",
    ...over,
  });
}

/** A home folder of a user named `alice`, in a temporary folder. */
function fakeHome(): string {
  const home = join(mkTemp("o2b-outdated-home-"), "alice");
  mkdirSync(home);
  return home;
}

/** Process facts that must not be asked. */
const never = (): OutdatedServerFacts => {
  throw new Error("the process table was asked for a mark that holds the facts");
};

/** The runtime probes the count now takes from its caller. */
const PROBES = {
  user: userAt(homedir()),
  alive: processAlive,
  identity: (pid: number, timeoutMs: number) => processStartIdentity(pid, timeoutMs),
  processFacts: (pid: number, identity: string) =>
    processServerFacts(pid, identity, { home: homedir() }),
};

/** The count with the runtime probes supplied and optional test overrides. */
const count = (
  store: { readonly deviceStateDir: string },
  now: number,
  options: Partial<Parameters<typeof countOutdatedServers>[2]> = {},
) => countOutdatedServers(store, now, { ...PROBES, ...options });

describe("the servers a check names", () => {
  test("none: no folder, or no live mark, names nobody", () => {
    const store = storeState();
    expect(count(store, NOW, { processFacts: never }).servers).toEqual([]);
    mkdirSync(outdatedServersDir(store), { recursive: true });
    expect(count(store, NOW, { processFacts: never }).servers).toEqual([]);
  });

  test("one mark that holds the facts is named by them, with its versions and times", () => {
    const store = storeState();
    const pid = liveChild();
    writeOutdatedServerMark(store, newMark(pid));
    const result = count(store, NOW, { processFacts: never });
    expect(result.count).toBe(1);
    expect(result.servers).toEqual([
      {
        pid,
        host: "Claude Code",
        project: "open-second-brain",
        folder: "osb-wt-banner",
        running: "2.6.1",
        installed: "2.6.2",
        started: "2026-12-01T09:30:00.000Z",
        refused_at: "2026-12-01T11:00:00.000Z",
      },
    ]);
  });

  test("a mark of an earlier release takes the facts from the process table, once its start is proven", () => {
    const store = storeState();
    const pid = liveChild();
    writeOutdatedServerMark(store, oldMark(pid));
    const asked: Array<[number, string]> = [];
    const facts: OutdatedServerFacts = {
      host: "Codex",
      project: null,
      folder: "~",
      started: "2026-12-01T08:00:00.000Z",
    };
    const result = count(store, NOW, {
      processFacts: (p, identity) => {
        asked.push([p, identity]);
        return facts;
      },
    });
    // The fallback is handed the identity the mark recorded, to prove again.
    expect(asked).toEqual([[pid, processStartIdentity(pid)!]]);
    expect(result.servers).toEqual([
      {
        pid,
        ...facts,
        running: "2.6.1",
        installed: "2.6.2",
        refused_at: "2026-12-01T11:00:00.000Z",
      },
    ]);
  });

  test("an old mark that cannot prove its server keeps its count and asks the process table nothing", () => {
    const store = storeState();
    const unrecorded = liveChild();
    const unreadable = liveChild();
    // No start recorded: nothing proves the live process is the server that wrote the mark.
    writeOutdatedServerMark(store, oldMark(unrecorded, { started: null }));
    // A start recorded, but none readable now: no proof either.
    writeOutdatedServerMark(store, oldMark(unreadable));
    const result = count(store, NOW, {
      identity: () => null,
      processFacts: never,
    });
    expect(result.count).toBe(2);
    expect(result.servers.map((row) => row.pid).toSorted((a, b) => a - b)).toEqual(
      [unrecorded, unreadable].toSorted((a, b) => a - b),
    );
    for (const row of result.servers) {
      expect(row).toMatchObject({ ...NO_SERVER_FACTS, running: "2.6.1", installed: "2.6.2" });
    }
  });

  test("facts a mark holds in a wrong shape are unknown, and the mark still counts", () => {
    const store = storeState();
    const pid = liveChild();
    mkdirSync(outdatedServersDir(store), { recursive: true });
    writeFileSync(
      join(outdatedServersDir(store), `${pid}.json`),
      JSON.stringify({
        ...oldMark(pid),
        client: 7,
        project: "",
        folder: null,
        server_started: "soon",
      }),
    );
    const result = count(store, NOW, { processFacts: never });
    expect(result.count).toBe(1);
    expect(result.servers[0]).toMatchObject({ pid, ...NO_SERVER_FACTS });
  });

  test("a project or folder name as long as a folder name can be is kept; a longer one is unknown", () => {
    const store = storeState();
    const pid = liveChild();
    const longest = "f".repeat(255);
    writeOutdatedServerMark(store, newMark(pid, { project: "p".repeat(201), folder: longest }));
    const kept = count(store, NOW, { processFacts: never }).servers[0];
    expect(kept).toMatchObject({ project: "p".repeat(201), folder: longest });
    writeOutdatedServerMark(
      store,
      newMark(pid, { project: "p".repeat(256), folder: `${longest}f` }),
    );
    const refused = count(store, NOW, { processFacts: never }).servers[0];
    expect(refused).toMatchObject({ project: null, folder: null });
  });

  test("many are named by project, folder and process id, whatever order the folder gives", () => {
    const store = storeState();
    const pids = [liveChild(), liveChild(), liveChild(), liveChild()];
    writeOutdatedServerMark(store, newMark(pids[0]!, { project: "zeta", folder: "zeta" }));
    writeOutdatedServerMark(store, newMark(pids[1]!, { project: "alpha", folder: "alpha-wt" }));
    writeOutdatedServerMark(store, newMark(pids[2]!, { project: "alpha", folder: "alpha" }));
    writeOutdatedServerMark(store, newMark(pids[3]!, { project: null, folder: "~", client: null }));
    const rows = count(store, NOW, { processFacts: never }).servers;
    expect(rows.map((r) => [r.project, r.folder])).toEqual([
      ["alpha", "alpha"],
      ["alpha", "alpha-wt"],
      ["zeta", "zeta"],
      [null, "~"],
    ]);
    expect(rows[3]?.host).toBeNull();
  });

  test.skipIf(process.platform === "win32" || Bun.which("sleep") === null)(
    "past the cap the count goes on and the names stop",
    () => {
      const store = storeState();
      const total = OUTDATED_SERVERS_NAMED_MAX + 2;
      for (let i = 0; i < total; i += 1) writeOutdatedServerMark(store, newMark(liveChild()));
      const result = count(store, NOW, { processFacts: never });
      expect(result.count).toBe(total);
      expect(result.servers).toHaveLength(OUTDATED_SERVERS_NAMED_MAX);
    },
  );
});

describe("names, never paths", () => {
  test("a folder is its last part, the home folder ~", () => {
    expect(
      serverFolderName(join(homedir(), "projects", "tools", "osb-wt-banner"), userAt(homedir())),
    ).toBe("osb-wt-banner");
    expect(serverFolderName(homedir(), userAt(homedir()))).toBe("~");
    expect(serverFolderName(`${homedir()}/`, userAt(homedir()))).toBe("~");
    expect(serverFolderName(null, userAt(homedir()))).toBeNull();
    expect(serverFolderName("", userAt(homedir()))).toBeNull();
  });

  test("a host is a known name, or a short plain word, else unknown", () => {
    expect(serverHostName("claude-code", userAt(homedir()))).toBe("Claude Code");
    expect(serverHostName("claude", userAt(homedir()))).toBe("Claude Code");
    expect(serverHostName("codex-mcp-client", userAt(homedir()))).toBe("Codex");
    expect(serverHostName("grok", userAt(homedir()))).toBe("Grok");
    expect(serverHostName("my-agent", userAt(homedir()))).toBe("my-agent");
    expect(serverHostName("2.1.332", userAt(homedir()))).toBeNull();
    expect(serverHostName("<b>x</b>", userAt(homedir()))).toBeNull();
    expect(serverHostName("/usr/bin/node --token=abc", userAt(homedir()))).toBeNull();
    expect(serverHostName("a".repeat(41), userAt(homedir()))).toBeNull();
    expect(serverHostName(undefined, userAt(homedir()))).toBeNull();
  });

  test("a name of the object's own machinery is a plain word, never that machinery", () => {
    expect(serverHostName("constructor", userAt(homedir()))).toBe("constructor");
    expect(serverHostName("toString", userAt(homedir()))).toBe("toString");
    expect(serverHostName("hasOwnProperty", userAt(homedir()))).toBe("hasOwnProperty");
    expect(serverHostName("__proto__", userAt(homedir()))).toBeNull();
  });

  test("a project is the board's name of the folder's repository, none outside projects", () => {
    const root = mkTemp("o2b-outdated-project-");
    const repo = join(root, "repo-name");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, "src"));
    expect(serverProjectName(join(repo, "src"), null, homedir(), PULSE_HOST_FACTS)).toBe(
      "repo-name",
    );
    expect(serverProjectName(root, null, homedir(), PULSE_HOST_FACTS)).toBeNull();
    expect(serverProjectName(null, null, homedir(), PULSE_HOST_FACTS)).toBeNull();
  });

  test.skipIf(process.platform !== "linux")(
    "the process table gives the parent program, the folder's name and the start, on Linux",
    () => {
      const root = mkTemp("o2b-outdated-proc-");
      const folder = join(root, "work-folder");
      mkdirSync(folder);
      const before = Date.now();
      const pid = liveChild(folder);
      const facts = processServerFacts(pid, processStartIdentity(pid)!, { home: homedir() });
      expect(facts.folder).toBe("work-folder");
      expect(facts.project).toBeNull();
      // The child's parent is this test process: its program name, not its arguments.
      expect(facts.host).toBe(serverHostName(basename(process.argv0), userAt(homedir())));
      const started = Date.parse(facts.started ?? "");
      expect(Math.abs(started - before)).toBeLessThan(5_000);
      expect(
        processServerFacts(pid, processStartIdentity(pid)!, {
          platform: "darwin",
          home: homedir(),
        }),
      ).toEqual(NO_SERVER_FACTS);
    },
  );
});

describe.skipIf(process.platform !== "linux")(
  "the process table, read no further than the server's own facts need",
  () => {
    test.skipIf(Bun.which("mkfifo") === null)(
      "of a parent's arguments only the first is read; the rest stays unread",
      async () => {
        // A pipe tells what was read: the bytes after the first argument must
        // still be in it. The reader runs in a child, which a read to the end
        // (the pipe never ends while this test holds its writing side) would hang.
        const dir = mkTemp("o2b-outdated-cmdline-");
        const pipe = join(dir, "cmdline");
        expect(Bun.spawnSync(["mkfifo", pipe]).exitCode).toBe(0);
        const probe = join(dir, "probe.ts");
        const facts = join(import.meta.dir, "../../../src/core/runtime/process-identity.ts");
        writeFileSync(
          probe,
          `import { firstArgument } from ${JSON.stringify(facts)};\n` +
            "process.stdout.write(String(firstArgument(process.argv[2])));\n",
        );
        const fd = openSync(pipe, "r+");
        try {
          writeSync(fd, "claude\0--token=SECRET\0");
          const reader = Bun.spawn([process.execPath, probe, pipe], { stdout: "pipe" });
          const deadline = setTimeout(() => reader.kill(9), 5_000);
          const said = await new Response(reader.stdout).text();
          await reader.exited;
          clearTimeout(deadline);
          expect(said).toBe("claude");
          const rest = Buffer.alloc(64);
          expect(rest.subarray(0, readSync(fd, rest)).toString()).toBe("--token=SECRET\0");
        } finally {
          closeSync(fd);
        }
      },
      15_000,
    );

    test("a server inside an associated folder names no project: which vault it serves is unknown", () => {
      const root = mkTemp("o2b-outdated-assoc-");
      const outer = join(root, "outer");
      const sub = join(outer, "associated", "sub");
      mkdirSync(join(outer, ".git"), { recursive: true });
      mkdirSync(sub, { recursive: true });
      const plain = liveChild(sub);
      expect(
        processServerFacts(plain, processStartIdentity(plain)!, { home: homedir() }),
      ).toMatchObject({
        project: "outer",
        folder: "sub",
      });
      mkdirSync(join(root, "some-vault"));
      linkProject(join(outer, "associated"), join(root, "some-vault"));
      const associated = liveChild(sub);
      expect(
        processServerFacts(associated, processStartIdentity(associated)!, { home: homedir() }),
      ).toMatchObject({
        project: null,
        folder: "sub",
      });
    });
  },
);

describe.skipIf(process.platform !== "linux")(
  "the process table describes only the proven server",
  () => {
    test("a process of another start than the mark recorded (a reused pid) is not described", () => {
      const folder = join(mkTemp("o2b-outdated-reused-"), "reused");
      mkdirSync(folder);
      const pid = liveChild(folder);
      expect(processServerFacts(pid, "linux:another-boot:1", { home: homedir() })).toEqual(
        NO_SERVER_FACTS,
      );
      // The same process under the start it has is described.
      expect(processServerFacts(pid, processStartIdentity(pid)!, { home: homedir() }).folder).toBe(
        "reused",
      );
    });

    test("a process of another user is not described, its folder never read", () => {
      const folder = join(mkTemp("o2b-outdated-foreign-"), "foreign");
      mkdirSync(folder);
      const pid = liveChild(folder);
      const own = process.getuid?.() ?? 0;
      expect(
        processServerFacts(pid, processStartIdentity(pid)!, { uid: own + 1, home: homedir() }),
      ).toEqual(NO_SERVER_FACTS);
      expect(
        processServerFacts(pid, processStartIdentity(pid)!, { uid: own, home: homedir() }).folder,
      ).toBe("foreign");
    });

    test("a process whose start changes while it is read (the pid reused meanwhile) is not described", () => {
      const pid = liveChild(mkTemp("o2b-outdated-race-"));
      const proven = processStartIdentity(pid)!;
      const seen: number[] = [];
      // Proven when the reads begin, another process when they end.
      const identity = (p: number): string | null => {
        seen.push(p);
        return seen.length === 1 ? proven : "linux:another-boot:2";
      };
      expect(processServerFacts(pid, proven, { identity, home: homedir() })).toEqual(
        NO_SERVER_FACTS,
      );
      expect(seen).toEqual([pid, pid]);
    });
  },
);

describe("the user's name is never shown for the home folder", () => {
  test("a repository at the home folder names no project; one named so elsewhere stays", () => {
    const home = fakeHome();
    mkdirSync(join(home, ".git"));
    mkdirSync(join(home, "notes"));
    expect(serverProjectName(home, null, home, PULSE_HOST_FACTS)).toBeNull();
    expect(serverProjectName(join(home, "notes"), null, home, PULSE_HOST_FACTS)).toBeNull();
    // A repository the user named after themself, away from the home folder: their choice.
    const elsewhere = join(home, "code", "alice");
    mkdirSync(join(elsewhere, ".git"), { recursive: true });
    expect(serverProjectName(elsewhere, null, home, PULSE_HOST_FACTS)).toBe("alice");
  });

  test("a worktree of a repository at the home folder names no project", () => {
    const home = fakeHome();
    const gitdir = join(home, ".git", "worktrees", "wt");
    mkdirSync(gitdir, { recursive: true });
    writeFileSync(join(gitdir, "commondir"), "../..\n");
    const worktree = join(mkTemp("o2b-outdated-wt-"), "wt");
    mkdirSync(worktree);
    writeFileSync(join(worktree, ".git"), `gitdir: ${gitdir}\n`);
    expect(serverProjectName(worktree, null, home, PULSE_HOST_FACTS)).toBeNull();
  });

  test("a folder named as the user is not named; the home folder is ~", () => {
    const home = fakeHome();
    expect(serverFolderName(home, userAt(home))).toBe("~");
    expect(serverFolderName(join(mkTemp("o2b-outdated-copy-"), "alice"), userAt(home))).toBeNull();
    expect(serverFolderName(join(mkTemp("o2b-outdated-copy-"), "ALICE"), userAt(home))).toBeNull();
    expect(serverFolderName(join(home, "alice-notes"), userAt(home))).toBe("alice-notes");
  });

  test("the account the caller passes is withheld, not the one the process runs as", () => {
    const home = fakeHome();
    const other: PulseUser = { home, account: "carol" };
    const parent = mkTemp("o2b-outdated-account-");
    const own = ownAccount();
    expect(serverFolderName(join(parent, "carol"), other)).toBeNull();
    expect(serverHostName("Carol", other)).toBeNull();
    if (own !== null) expect(serverFolderName(join(parent, own), other)).toBe(own);
  });

  test("an account that cannot be read still withholds the home folder's name", () => {
    const home = fakeHome();
    const unread: PulseUser = { home, account: null };
    expect(serverFolderName(join(mkTemp("o2b-outdated-unread-"), "alice"), unread)).toBeNull();
    expect(serverHostName("alice", unread)).toBeNull();
    expect(serverFolderName(home, unread)).toBe("~");
    expect(() => serverHostName("my-agent", { home } as PulseUser)).toThrow("account");
  });

  test("a host named as the user is not named", () => {
    const home = fakeHome();
    expect(serverHostName("alice", userAt(home))).toBeNull();
    expect(serverHostName("claude-code", userAt(home))).toBe("Claude Code");
    expect(serverHostName("my-agent", userAt(home))).toBe("my-agent");
  });

  test.skipIf(process.platform !== "linux")(
    "a server working in a home folder that is a repository is shown as the home folder",
    () => {
      const home = fakeHome();
      mkdirSync(join(home, ".git"));
      const pid = liveChild(home);
      const facts = processServerFacts(pid, processStartIdentity(pid)!, { home });
      expect(facts).toMatchObject({ project: null, folder: "~" });
    },
  );
});
