/**
 * The forwarder for Windows (`native/forward/o2b-forward-win.c`), built here
 * and run against stand-ins of the shared process on named pipes
 * (`openspec` capability `shared-process-windows`): it does on Windows what
 * `o2b-forward.c` does on Linux and macOS.
 *
 * Not tested: a pipe or a run folder that another user owns. Making either
 * takes a second account or an administrator. What the program does with a pipe it must not use is
 * tested with one that denies access, which takes the same way out.
 */

import { afterEach, describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { SHARED_NO_PLACE_EXIT, SHARED_NOT_SERVED_EXIT } from "../../../src/cli/mcp-shared.ts";
import { SHARED_SESSION_ONLY_ENV } from "../../../src/core/runtime/index.ts";
import { loadSharedProtocol, sharedPaths } from "../../../src/core/serving/index.ts";
import { socketOf, statusOf } from "./fixtures/forwarder-sessions.ts";
import {
  alive,
  call,
  canBuild,
  canRun,
  type Frame,
  initialize,
  job,
  lose,
  onePlacePipe,
  pipeName,
  pipeServer,
  publish,
  served,
  type Session,
  VERSION,
  waitFor,
  whyNot,
  windowsForwarder,
} from "./fixtures/forwarder-windows.ts";
import { isOutside, testOutside } from "./fixtures/forwarder-windows-outside.ts";

const { ASK_BYTE, inheritedFacts, SHARED_PROTOCOL, THERE_LINE } = await loadSharedProtocol();
const { mkTemp, place, printed, start, built } = windowsForwarder();

const TIMEOUT = { timeout: 60_000 };
const FROM_THE_START = "running this session as a process of its own";
const FROM_NOW_ON = "continuing with a server of this session's own";
const WORD = "0123456789abcdef0123456789abcdef";
const ROOT = join(import.meta.dir, "../../..");
const OFF = { OPEN_SECOND_BRAIN_SHARED_SERVER: "off" };

/** Words that a command line must carry unchanged. */
const AWKWARD_WORDS = [
  "a word with spaces",
  'a "quoted" word',
  "C:\\a folder\\",
  "C:\\a\\b",
  'back\\\\"slash',
  "\\\\server\\share\\",
  '"',
  "",
  "*",
  "déjà vu à Noël",
  "%PATH%",
  "a&b^c",
];

test.skipIf(process.platform !== "win32" || process.env["CI"] !== "true")(
  "the Windows build machine has a compiler for the forwarder, so the program is run there",
  () => {
    expect(canBuild).toBe(true);
  },
);

const WHOLE_FILE_MS = 5 * 60_000;

test.skipIf(!canBuild)(
  "where the machine keeps its programs in a job, all of this file runs outside of it",
  async () => {
    if (isOutside()) expect(job).toEqual({ inside: false, limits: 0 });
    console.log(`the job of this machine: ${JSON.stringify(job)}`);
    if (!job.inside) return;
    const { code, output } = await testOutside(
      import.meta.path,
      mkTemp("o2b-fw-out-"),
      WHOLE_FILE_MS,
    );
    console.log(output);
    expect(code).toBe("0");
    expect(output).toMatch(/^\s*[1-9]\d* pass$/m);
    // The case before this file's groups is the one that needs the job; the
    // compiler case runs only when CI is set.
    const skips = process.env["CI"] === "true" ? 1 : 2;
    expect(output).toMatch(new RegExp(`^\\s*${skips} skip$`, "m"));
  },
  { timeout: WHOLE_FILE_MS + 60_000 },
);

test("both forwarders are built on the one header that holds the limits, codes and texts", () => {
  for (const file of ["o2b-forward.c", "o2b-forward-win.c"]) {
    const source = readFileSync(join(ROOT, "native", "forward", file), "utf8");
    expect(source).toContain('#include "forward-core.h"');
    expect(source).not.toMatch(
      /#define (?:PROTOCOL|HELLO_MAX_BYTES|CANNOT_SHARE|NO_PLACE|RECONNECTS)\b/,
    );
  }
});

test.skipIf(!job.inside)(
  "a session in the job of this machine gets a server of its own, and nothing is started that would end with it",
  async () => {
    const at = place();
    const session = start(at);
    expect((await served(session, 1)).serves).toBe(false);
    expect(at.starts()).toEqual([]);
    expect(await session.end()).toBe(0);
    expect(await session.stderr()).toContain(`would end with this host; ${FROM_THE_START}`);
  },
  TIMEOUT,
);

describe.skipIf(!canRun)(`the address on Windows${whyNot}`, () => {
  test("lies in the run folder of the user, under the key of root, version, config and home", () => {
    const at = place();
    expect(printed(at)).toBe(`${at.address}\n`);
    expect(existsSync(at.run)).toBe(false); // only asked for
  });

  test("another letter case or a longer way to the code root makes no second key", () => {
    const at = place();
    const roundabout = join(at.root, "SRC").replaceAll("\\", "/");
    expect(printed({ ...at, root: `${roundabout}/..` })).toBe(`${at.address}\n`);
    expect(printed({ ...at, root: at.root.toUpperCase() })).toBe(`${at.address}\n`);
  });

  test("it is the one the command line finds, however the config is named", () => {
    const at = place();
    const rows: Array<[string[], Record<string, string>]> = [
      [[], {}],
      [["--config", "C:\\a folder\\c.yaml"], {}],
      [["--config=C:/a folder/../c.yaml"], {}],
      [["--config", "below\\c.yaml"], {}],
      [["--config", "\\rooted\\c.yaml"], {}],
      [["--config", "déjà.yaml"], {}],
      [["--config", "first.yaml", "--config=last.yaml"], {}],
      [[], { OPEN_SECOND_BRAIN_CONFIG: "~\\c.yaml" }],
      [[], { OPEN_SECOND_BRAIN_CONFIG: "~/below/c.yaml" }],
      [[], { OPEN_SECOND_BRAIN_CONFIG: "relative.yaml" }],
      [[], { XDG_CONFIG_HOME: "~" }],
      [[], { XDG_CONFIG_HOME: "C:/xdg/" }],
      [[], { LOCALAPPDATA: "" }],
      [[], { LOCALAPPDATA: "relative" }],
    ];
    const seen = new Set<string>();
    const cwd = dirname(at.root);
    for (const [argv, more] of rows) {
      const env = { ...at.env, ...more };
      const { socket } = sharedPaths({ root: at.root, version: VERSION, argv, cwd, env });
      const out = printed({ ...at, env }, argv);
      expect({ argv, more, out }).toEqual({ argv, more, out: `${socket}\n` });
      seen.add(socket);
    }
    expect(seen.size).toBeGreaterThan(10);
  });
});

describe.skipIf(!canRun)(`a session on Windows${whyNot}`, () => {
  test(
    "its hello says who it is and carries the word of the address, its lines pass both ways",
    async () => {
      const at = place();
      const cwd = join(dirname(at.root), "projet été");
      mkdirSync(cwd);
      const session = start(at, ["--scope", "writer"], { cwd, env: { O2B_TEST_WORD: "Noël" } });
      expect((await initialize(session))["result"]).toBeDefined();
      expect((await served(session, 2)).serves).toBe(true);
      const [hello] = at.hellos();
      expect(hello).toMatchObject({
        o2b_hello: 1,
        protocol: SHARED_PROTOCOL,
        version: VERSION,
        root: at.root,
        argv: ["--scope", "writer"],
        cwd,
      });
      expect(hello?.["o2b_door"]).toMatch(/^[0-9a-f]{32}$/);
      const env = hello?.["env"] as Record<string, string>;
      expect(env["O2B_TEST_WORD"]).toBe("Noël");
      expect(Object.keys(env).filter((name) => name === "" || name.startsWith("="))).toEqual([]);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toBe("");
    },
    TIMEOUT,
  );

  test(
    "the package it lies in can be replaced under an open session, as an update does it",
    async () => {
      const at = place();
      const modules = mkTemp("o2b-fw-package-");
      const folder = join(modules, "open-second-brain");
      const program = join(folder, "bin", "o2b-forward.exe");
      const install = (): void => {
        mkdirSync(dirname(program), { recursive: true });
        copyFileSync(built(), program);
      };
      install();
      const session = start(at, [], { program });
      await initialize(session);
      // A package manager moves the old folder aside and puts the new one in its place.
      const aside = join(modules, ".open-second-brain-old");
      renameSync(folder, aside);
      install();
      expect((await served(session, 1)).serves).toBe(true);
      const next = start(at, [], { program });
      await initialize(next);
      expect(await next.end()).toBe(0);
      expect(await session.end()).toBe(0);
      rmSync(aside, { recursive: true, maxRetries: 20, retryDelay: 50 });
    },
    TIMEOUT,
  );

  test(
    "arguments with spaces, quotes, backslashes and letters beyond ASCII arrive as they are, at a shared process and at a server of its own",
    async () => {
      const at = place();
      const shared = start(at, AWKWARD_WORDS);
      await initialize(shared);
      expect(at.hellos()[0]?.["argv"]).toEqual(AWKWARD_WORDS);
      const own = start(at, AWKWARD_WORDS, { env: OFF });
      const answer = await served(own, 1);
      expect(answer.serves).toBe(false);
      expect(answer.words).toEqual(["mcp", ...AWKWARD_WORDS]);
      expect(await own.end()).toBe(0);
      expect(await shared.end()).toBe(0);
    },
    TIMEOUT,
  );

  test(
    "sessions that start at once share one process, which gets nothing of any of them",
    async () => {
      const at = place();
      const mine = Object.fromEntries(
        SHARED_SESSION_ONLY_ENV.filter((n) => n !== "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE").map(
          (name) => [name, "x"],
        ),
      );
      const sessions = Array.from({ length: 6 }, () => start(at, [], { env: mine }));
      const answers = await Promise.all(sessions.map((session) => served(session, 1)));
      expect(answers.every((answer) => answer.serves)).toBe(true);
      expect(new Set(answers.map((answer) => answer.pid)).size).toBe(1);
      const [first, ...more] = at.starts();
      expect(more).toEqual([]);
      expect(first?.words.slice(3)).toEqual([
        "--socket",
        at.address,
        "--surroundings",
        JSON.stringify(at.hellos()[0]?.["surroundings"]),
      ]);
      expect(first?.timer).toBe("1");
      expect(first?.cwd).toMatch(/^[A-Z]:\\$/i);
      const names = (first?.names ?? []).map((name) => name.toUpperCase());
      expect(names.filter((name) => Object.hasOwn(mine, name))).toEqual([]);
      // One of them ends: the process stays for the others.
      expect(await sessions[0]!.end()).toBe(0);
      expect((await served(sessions[1]!, 2)).pid).toBe(answers[0]!.pid);
      const codes = await Promise.all(sessions.slice(1).map((session) => session.end()));
      expect(codes).toEqual([0, 0, 0, 0, 0]);
      expect((await Promise.all(sessions.map((s) => s.stderr()))).join("")).toBe("");
    },
    TIMEOUT,
  );

  test(
    "the shared process is ended by force: the call in flight gets one error, the next one a new process",
    async () => {
      const at = place();
      const session = start(at);
      await initialize(session);
      const { pid } = await served(session, 2);
      session.send({ jsonrpc: "2.0", id: "held", method: "hold" });
      session.send({ jsonrpc: "2.0", method: "crash" });
      const error = (await session.answer("held"))["error"] as Frame;
      expect(error["code"]).toBe(-32603);
      expect(String(error["message"])).toContain("may have been carried out");
      const after = await served(session, 3);
      expect(after.serves).toBe(true);
      expect(after.pid).not.toBe(pid);
      expect(at.starts()).toHaveLength(2);
      expect(await session.end()).toBe(0);
      const ids = session.frames().map((frame) => frame["id"]);
      expect(ids).toEqual(["init", 2, "held", 3]);
      expect(await session.stderr()).toBe("");
    },
    TIMEOUT,
  );

  test(
    "after the fourth loss it goes on with a server of its own, whose end is that of the session",
    async () => {
      const at = place();
      const session = start(at);
      await initialize(session);
      for (let loss = 1; loss <= 4; loss += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one loss after the other
        expect((await served(session, `before-${loss}`)).serves).toBe(true);
        // oxlint-disable-next-line no-await-in-loop -- one loss after the other
        await lose(session, `held-${loss}`);
      }
      const own = await served(session, "own");
      expect(own.serves).toBe(false);
      expect(at.starts()).toHaveLength(4);
      session.send({ jsonrpc: "2.0", id: "held", method: "hold" });
      session.send({ jsonrpc: "2.0", method: "crash" });
      expect((await session.answer("held"))["error"]).toBeDefined();
      expect(await session.exited).toBe(1);
      const said = await session.stderr();
      expect(said.split(FROM_NOW_ON)).toHaveLength(2);
      expect(said).toContain("lost too often");
    },
    TIMEOUT,
  );
});

describe.skipIf(!canRun)(`what a session on Windows inherited${whyNot}`, () => {
  test("is read by the program under the names the server knows, the same at each start", () => {
    const read = (): string => Bun.spawnSync([built(), "--surroundings"]).stdout.toString();
    const facts = JSON.parse(read()) as Record<string, unknown>;
    expect(Object.keys(facts).toSorted()).toEqual(Object.keys(inheritedFacts("win32")).toSorted());
    expect(Object.values(facts).filter((value) => typeof value !== "string")).toEqual([]);
    expect(read()).toBe(read());
  });
});

describe.skipIf(!canRun)(`a shared process on Windows that says nothing${whyNot}`, () => {
  const ASK = String.fromCharCode(ASK_BYTE);
  const reply = (id: unknown): string => `${JSON.stringify({ jsonrpc: "2.0", id, result: {} })}\n`;

  test(
    "to a new session: the wait for the welcome ends with the start budget",
    async () => {
      const at = place();
      const silent = await pipeServer(at, () => {});
      try {
        const began = Date.now();
        const session = start(at, [], { env: { O2B_FORWARD_START_MS: "1000" } });
        expect((await served(session, 1)).serves).toBe(false);
        expect(Date.now() - began).toBeLessThan(9500);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toContain("did not answer the hello");
      } finally {
        await silent.close();
      }
    },
    TIMEOUT,
  );

  test(
    "to an open session: one error for the call, a server of its own for the next, nothing sent twice",
    async () => {
      const at = place();
      const lines: string[] = [];
      const silent = await pipeServer(at, (conn, line) => {
        lines.push(line);
        if (line.includes('"o2b_hello"')) conn.write('{"o2b_welcome":1}\n');
        else if (line.includes('"init"')) conn.write(reply("init"));
      });
      try {
        const session = start(at, [], { env: { O2B_FORWARD_ASK_MS: "200" } });
        await initialize(session);
        session.send(call("held"));
        const error = (await session.answer("held"))["error"] as Frame;
        expect(String(error["message"])).toContain("may have been carried out");
        expect((await served(session, "next")).serves).toBe(false);
        expect(lines.slice(3)).toEqual([JSON.stringify(call("held")), ASK]);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toContain("no longer answers");
      } finally {
        await silent.close();
      }
    },
    TIMEOUT,
  );

  test(
    "but is there when asked: a long call is waited for, and the host reads nothing of it",
    async () => {
      const at = place();
      let asked = 0;
      const busy = await pipeServer(at, (conn, line) => {
        if (line === ASK) {
          asked += 1;
          conn.write(asked === 12 ? `${THERE_LINE}${reply("long")}` : THERE_LINE);
        } else if (line.includes('"o2b_hello"')) conn.write('{"o2b_welcome":1}\n');
        else if (line.includes('"init"')) conn.write(reply("init"));
      });
      try {
        const session = start(at, [], { env: { O2B_FORWARD_ASK_MS: "200" } });
        await initialize(session);
        session.send(call("long"));
        expect((await session.answer("long"))["result"]).toBeDefined();
        expect(session.frames()).toHaveLength(2);
      } finally {
        await busy.close();
      }
    },
    TIMEOUT,
  );
});

describe.skipIf(!canRun)(`the end of a session on Windows${whyNot}`, () => {
  test(
    "the host closes the input while a call runs: its answer is still written, and the process read one end mark",
    async () => {
      const at = place();
      const session = start(at);
      await initialize(session);
      session.send(call("slow", { after: 500 }));
      expect(await session.end()).toBe(0);
      expect((await session.answer("slow"))["result"]).toBeDefined();
      expect(at.ends()).toHaveLength(1);
      expect(await session.stderr()).toBe("");
    },
    TIMEOUT,
  );

  test(
    "the end mark is a line of its own, also after a last line without an end",
    async () => {
      const at = place();
      const lines: string[] = [];
      const server = await pipeServer(at, (conn, line) => {
        lines.push(line);
        if (lines.length === 1) conn.write('{"o2b_welcome":1}\n');
        else if (line === "\u0004") conn.end();
      });
      try {
        const session = start(at);
        session.sendRaw(`${JSON.stringify(call(1))}\n${JSON.stringify(call(2))}`);
        expect(await session.end()).toBe(0);
        expect(lines.slice(1)).toEqual([
          JSON.stringify(call(1)),
          JSON.stringify(call(2)),
          "\u0004",
        ]);
        // Neither was answered before the process hung up.
        expect(session.frames().map((frame) => frame["error"] !== undefined)).toEqual([true, true]);
      } finally {
        await server.close();
      }
    },
    TIMEOUT,
  );

  test(
    "a server of its own that took the place of the forwarder reads the end of the input and ends in order",
    async () => {
      const at = place();
      const session = start(at, [], { env: OFF });
      session.send(call("slow", { after: 300 }));
      expect(await session.end()).toBe(0);
      expect((await session.answer("slow"))["result"]).toBeDefined();
      expect(at.ends()).toHaveLength(1);
    },
    TIMEOUT,
  );

  test(
    "a server of its own after four losses gets the last line and the end of the input too",
    async () => {
      const at = place();
      const session = start(at);
      await initialize(session);
      for (let loss = 1; loss <= 4; loss += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one loss after the other
        await lose(session, `held-${loss}`);
      }
      expect((await served(session, "own")).serves).toBe(false);
      session.sendRaw(JSON.stringify(call("last")));
      expect(await session.end()).toBe(0);
      expect((await session.answer("last"))["result"]).toBeDefined();
      expect(at.ends()).toHaveLength(1);
    },
    TIMEOUT,
  );

  test(
    "the forwarder is ended by force: its own server ends with it, the shared process stays",
    async () => {
      const at = place();
      const sharing = start(at);
      const other = start(at);
      const own = start(at, [], { env: OFF });
      const shared = await served(sharing, 1);
      await served(other, 1);
      const alone = await served(own, 1);
      expect(alone.serves).toBe(false);
      sharing.kill();
      own.kill();
      expect(await waitFor(() => !alive(alone.pid))).toBe(true);
      expect((await served(other, 2)).pid).toBe(shared.pid);
      expect(await other.end()).toBe(0);
    },
    TIMEOUT,
  );
});

/** The limits of a job object: it ends its programs when its last handle goes; a program may ask
 * to leave it; each new program is outside of it. */
const KILL_ON_CLOSE = 0x2000;
const MAY_LEAVE = 0x0800;
const LEAVES_UNASKED = 0x1000;

describe.skipIf(!canRun)(`a host on Windows that keeps its programs in a job${whyNot}`, () => {
  test.each([
    { job: "lets a program leave it", limits: KILL_ON_CLOSE | MAY_LEAVE },
    { job: "keeps no program a program starts", limits: KILL_ON_CLOSE | LEAVES_UNASKED },
  ])(
    "the job $job: the session is shared, and the shared process outlives the host",
    async ({ limits }) => {
      const at = place();
      const session = start(at, [], { job: limits });
      const { pid, serves } = await served(session, 1);
      expect(serves).toBe(true);
      const other = start(at);
      expect((await served(other, 1)).pid).toBe(pid);
      session.kill();
      await session.exited;
      expect((await served(other, 2)).pid).toBe(pid);
      expect(at.starts()).toHaveLength(1);
      expect(await other.end()).toBe(0);
    },
    TIMEOUT,
  );

  test(
    "the job lets nobody out: a server of its own, and nothing is started that would end with this host",
    async () => {
      const at = place();
      const session = start(at, [], { job: KILL_ON_CLOSE });
      expect((await served(session, 1)).serves).toBe(false);
      expect(at.starts()).toEqual([]);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("would end with this host");
    },
    TIMEOUT,
  );
});

describe.skipIf(!canRun)(`large lines on Windows${whyNot}`, () => {
  test(
    "a server that writes before it reads, and a session that sends meanwhile, both get everything",
    async () => {
      const at = place();
      const big = "x".repeat(700_000);
      let got = 0;
      const server = await pipeServer(at, (conn, line) => {
        if (line.includes('"o2b_hello"')) {
          conn.write('{"o2b_welcome":1}\n');
          // Far more than the pipe holds, before anything of the session is answered.
          for (let i = 0; i < 4; i += 1) {
            conn.write(`${JSON.stringify({ jsonrpc: "2.0", method: "note", params: { big } })}\n`);
          }
        } else if (line === "\u0004") {
          conn.end();
        } else {
          const frame = JSON.parse(line) as Frame;
          got += String((frame["params"] as Frame)["big"]).length;
          conn.write(`${JSON.stringify({ jsonrpc: "2.0", id: frame["id"], result: {} })}\n`);
        }
      });
      try {
        const session = start(at);
        for (let id = 1; id <= 4; id += 1) session.send(call(id, { big }));
        await session.answer(4);
        expect(got).toBe(4 * big.length);
        expect(session.frames().filter((frame) => frame["method"] === "note")).toHaveLength(4);
        expect(await session.end()).toBe(0);
      } finally {
        await server.close();
      }
    },
    TIMEOUT,
  );

  test(
    "what the server sends arrives while the session says nothing",
    async () => {
      const at = place();
      const server = await pipeServer(at, (conn, line) => {
        if (line === "\u0004") {
          conn.end();
          return;
        }
        conn.write('{"o2b_welcome":1}\n');
        setTimeout(() => conn.write('{"jsonrpc":"2.0","method":"note"}\n'), 300);
      });
      try {
        const session = start(at);
        expect(await waitFor(() => session.frames().length === 1)).toBe(true);
        expect(await session.end()).toBe(0);
      } finally {
        await server.close();
      }
    },
    TIMEOUT,
  );
});

describe.skipIf(!canRun)(`a start that fails on Windows${whyNot}`, () => {
  test(
    "it says that this machine cannot share: a server of its own at once, and no second start",
    async () => {
      const at = place();
      at.plan([SHARED_NOT_SERVED_EXIT, SHARED_NOT_SERVED_EXIT]);
      const session = start(at);
      expect((await served(session, 1, 25_000)).serves).toBe(false);
      expect(at.starts()).toHaveLength(1);
      expect(await session.end()).toBe(0);
      const said = await session.stderr();
      expect(said).toContain("cannot serve on this machine");
      expect(said).toContain(FROM_THE_START);
    },
    TIMEOUT,
  );

  test.each([
    ["its place was taken by a process that is gone", 0],
    ["its place did not come free", SHARED_NO_PLACE_EXIT],
    ["it was ended by force", "killed"],
  ] as const)(
    "%s: another one is started, and the session is shared",
    async (_, how) => {
      const at = place();
      at.plan([how]);
      const session = start(at);
      expect((await served(session, 1)).serves).toBe(true);
      expect(at.starts()).toHaveLength(2);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toBe("");
    },
    TIMEOUT,
  );

  test(
    "a second start that fails does not give up the first, which answers later",
    async () => {
      const at = place();
      at.plan([{ after: 8000 }]);
      const bun = join(dirname(at.root), "bun.exe");
      // No link: that of a running program could not be removed after the test.
      copyFileSync(process.execPath, bun);
      const session = start(at, [], { bun, env: { O2B_FORWARD_START_MS: "12000" } });
      expect(await waitFor(() => at.starts().length === 1)).toBe(true);
      // A running program can be renamed, and no other one starts under the old name.
      renameSync(bun, `${bun}.moved`);
      expect((await served(session, 1, 15_000)).serves).toBe(true);
      expect(at.starts()).toHaveLength(1);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toBe("");
    },
    TIMEOUT,
  );

  test(
    "it is ended by force twice: a server of its own, before the time is up",
    async () => {
      const at = place();
      at.plan(["killed", "killed"]);
      const session = start(at);
      expect((await served(session, 1, 15_000)).serves).toBe(false);
      expect(at.starts()).toHaveLength(2);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("ended twice");
    },
    TIMEOUT,
  );
});

describe.skipIf(!canRun)(`an address on Windows that serves nobody${whyNot}`, () => {
  test.each([
    ["is empty", ""],
    ["has one line", `${pipeName()}\n`],
    ["names no pipe of the product", `\\\\.\\pipe\\else\n${WORD}\n`],
    ["holds more than two lines", `${pipeName()}\n${WORD}\nmore\n`],
    ["names a pipe that is gone", `${pipeName()}\n${WORD}\n`],
  ])(
    "a file that %s counts as none: a process is started",
    async (_, text) => {
      const at = place();
      mkdirSync(at.run, { recursive: true });
      writeFileSync(at.address, text);
      const session = start(at);
      expect((await served(session, 1)).serves).toBe(true);
      expect(at.starts()).toHaveLength(1);
      expect(await session.end()).toBe(0);
    },
    TIMEOUT,
  );

  test(
    "a process that is ending refuses the hello: it is asked again, with the word of that address",
    async () => {
      const at = place();
      const doors: unknown[] = [];
      const server = await pipeServer(at, (conn, line, nth) => {
        if (line === "\u0004") {
          conn.end();
          return;
        }
        const frame = JSON.parse(line) as Frame;
        if (frame["o2b_hello"] !== 1) {
          conn.write(`${JSON.stringify({ jsonrpc: "2.0", id: frame["id"], result: { nth } })}\n`);
          return;
        }
        doors.push(frame["o2b_door"]);
        if (nth <= 2) conn.end('{"o2b_refused":"draining","message":"ending"}\n');
        else conn.write('{"o2b_welcome":1}\n');
      });
      try {
        const session = start(at);
        session.send(call(1));
        expect((await session.answer(1))["result"]).toEqual({ nth: 3 });
        expect(doors).toEqual([server.word, server.word, server.word]);
        expect(at.starts()).toEqual([]);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toBe("");
      } finally {
        await server.close();
      }
    },
    TIMEOUT,
  );

  test(
    "every other refusal is final: a server of its own, and the refusal is named",
    async () => {
      const at = place();
      let asked = 0;
      const server = await pipeServer(at, (conn) => {
        asked += 1;
        conn.end('{"o2b_refused":"door","message":"another word"}\n');
      });
      try {
        const session = start(at);
        expect((await served(session, 1)).serves).toBe(false);
        expect(asked).toBe(1);
        expect(at.starts()).toEqual([]);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toContain("another word");
      } finally {
        await server.close();
      }
    },
    TIMEOUT,
  );
});

describe.skipIf(!canRun)(`a pipe or a folder of Windows that lets nobody in${whyNot}`, () => {
  const closers: Array<() => void> = [];
  afterEach(() => {
    for (const close of closers.splice(0)) close();
  });

  test(
    "the pipe is busy: the session waits, starts no second process, and is served once a place is free",
    async () => {
      const at = place();
      const busy = pipeName();
      closers.push(await onePlacePipe(busy, null));
      publish(at, busy, WORD);
      const session = start(at);
      session.send(call(1));
      await Bun.sleep(1500);
      expect(at.commands()).toEqual([]);
      const server = await pipeServer(at, (conn, line) => {
        if (line === "\u0004") conn.end();
        else if (line.includes('"o2b_hello"')) conn.write('{"o2b_welcome":1}\n');
        else conn.write('{"jsonrpc":"2.0","id":1,"result":{"late":true}}\n');
      });
      try {
        expect((await session.answer(1))["result"]).toEqual({ late: true });
        expect(at.commands()).toEqual([]);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toBe("");
      } finally {
        await server.close();
      }
    },
    TIMEOUT,
  );

  test(
    "the pipe stays busy: a server of its own once the time is up",
    async () => {
      const at = place();
      const busy = pipeName();
      closers.push(await onePlacePipe(busy, null));
      publish(at, busy, WORD);
      const session = start(at, [], { env: { O2B_FORWARD_START_MS: "400" } });
      expect((await served(session, 1)).serves).toBe(false);
      expect(at.starts()).toEqual([]);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("takes no more connections");
    },
    TIMEOUT,
  );

  test(
    "the pipe denies access: a server of its own at once, and nothing is started",
    async () => {
      const at = place();
      const barred = pipeName();
      closers.push(await onePlacePipe(barred, "D:P(D;;GA;;;WD)"));
      publish(at, barred, WORD);
      const session = start(at);
      expect((await served(session, 1, 15_000)).serves).toBe(false);
      expect(at.starts()).toEqual([]);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("other rights");
    },
    TIMEOUT,
  );

  test(
    "the run folder is a link: a server of its own, and nothing is started or written behind it",
    async () => {
      const at = place();
      const behind = mkTemp("o2b-fw-behind-");
      mkdirSync(dirname(at.run), { recursive: true });
      symlinkSync(behind, at.run, "junction");
      const session = start(at);
      expect((await served(session, 1)).serves).toBe(false);
      expect(at.starts()).toEqual([]);
      expect(existsSync(at.address)).toBe(false);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("is not a folder of this user");
    },
    TIMEOUT,
  );
});

describe.skipIf(!canRun)(`the switch and the words on Windows${whyNot}`, () => {
  const settings: Array<[string, string, string | undefined, boolean]> = [
    ["the variable says off", "", " OFF ", false],
    ["the variable is no word", "", "ono", true],
    ["the machine setting says off", 'a: b\r\nmcp_shared_server: "Off"\r\n', undefined, false],
    [
      "the setting stands behind an encoding mark",
      "\uFEFFmcp_shared_server: off",
      undefined,
      false,
    ],
    ["the last line of two counts", "mcp_shared_server: off\nmcp_shared_server: on\n", "", true],
    ["the variable goes before the setting", "mcp_shared_server: off\n", "on", true],
  ];
  for (const [name, config, value, shared] of settings) {
    test(
      `${name}: ${shared ? "shared" : "a server of its own, and nothing is started"}`,
      async () => {
        const at = place();
        mkdirSync(dirname(at.run), { recursive: true });
        writeFileSync(join(dirname(at.run), "config.yaml"), config);
        const session = start(at, [], { env: { OPEN_SECOND_BRAIN_SHARED_SERVER: value } });
        expect((await served(session, 1)).serves).toBe(shared);
        expect(at.starts()).toHaveLength(shared ? 1 : 0);
        expect(await session.end()).toBe(0);
        expect(await session.stderr()).toBe("");
      },
      TIMEOUT,
    );
  }

  test(
    "a session that lost its process reads the setting again before it starts another one",
    async () => {
      const at = place();
      const config = join(dirname(at.run), "config.yaml");
      mkdirSync(dirname(config), { recursive: true });
      writeFileSync(config, "mcp_shared_server: on\n");
      const session = start(at, [], { env: { OPEN_SECOND_BRAIN_SHARED_SERVER: undefined } });
      await initialize(session);
      expect((await served(session, 1)).serves).toBe(true);
      writeFileSync(config, "mcp_shared_server: off\n");
      await lose(session, "held");
      expect((await served(session, 2)).serves).toBe(false);
      expect(at.starts()).toHaveLength(1);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("switched off");
    },
    TIMEOUT,
  );

  test(
    "a session with the secret store's passphrase never joins",
    async () => {
      const at = place();
      const session = start(at, [], { env: { OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE: "x" } });
      expect((await served(session, 1)).serves).toBe(false);
      expect(at.starts()).toEqual([]);
      expect(await session.end()).toBe(0);
      expect(await session.stderr()).toContain("passphrase");
    },
    TIMEOUT,
  );

  test.each([
    { words: ["--probe"] },
    { words: ["--scope", "writer", "--probe"] },
    { words: ["token", "--probe"] },
    { words: ["--transport", "http", "--probe"] },
  ])(
    "$words is no session: the ordinary command runs, and its exit code is returned",
    async ({ words }) => {
      const at = place();
      const session = start(at, words);
      expect(await session.exited).toBe(7);
      expect(at.commands().map((command) => command.words)).toEqual([["mcp", ...words]]);
      expect(await session.stderr()).toBe("");
    },
    TIMEOUT,
  );

  test(
    "paths longer than the old limit of the system",
    async () => {
      const at = place();
      const local = join(dirname(at.root), "a".repeat(120), "b".repeat(120));
      mkdirSync(local, { recursive: true });
      const session = start(at, [], { env: { LOCALAPPDATA: local } });
      expect((await served(session, 1)).serves).toBe(true);
      const words = at.starts()[0]?.words ?? [];
      const address = words[words.indexOf("--socket") + 1] ?? "";
      expect(address.startsWith(local)).toBe(true);
      expect(address.length).toBeGreaterThan(260);
      expect(await session.end()).toBe(0);
    },
    TIMEOUT,
  );
});

/** The answer to the first call the next server answers: one sent before the loss was seen is
 * answered with an error. */
async function afterLoss(session: Session): Promise<Frame> {
  for (let nth = 1; nth <= 20; nth += 1) {
    session.send(call(`after-${nth}`));
    // oxlint-disable-next-line no-await-in-loop -- one call after the other
    const answer = await session.answer(`after-${nth}`);
    if (String((answer["error"] as Frame | undefined)?.["code"]) !== "-32603") return answer;
  }
  throw new Error("no server answered");
}

describe.skipIf(!canRun)(`sessions on Windows against the real shared process${whyNot}`, () => {
  test(
    "two sessions share one process; it is ended by force, and the next one serves both",
    async () => {
      const home = mkTemp("o2b-fw-real-");
      const env: Record<string, string | undefined> = {
        ...process.env,
        USERPROFILE: home,
        LOCALAPPDATA: join(home, "local"),
        OPEN_SECOND_BRAIN_CONFIG: join(home, "config.yaml"),
        OPEN_SECOND_BRAIN_SHARED_SERVER: "on",
        OPEN_SECOND_BRAIN_MCP_SHARED_IDLE_EXIT_S: "2",
        O2B_FORWARD_START_MS: "30000",
      };
      mkdirSync(join(home, "local"));
      const socket = socketOf(env, [], home);
      const pids: number[] = [];
      try {
        const one = start({ root: ROOT, env }, [], { cwd: home });
        const two = start({ root: ROOT, env }, [], { cwd: home });
        await Promise.all([initialize(one), initialize(two)]);
        const status = await statusOf(socket);
        expect(status?.["connections"]).toHaveLength(2);
        pids.push(Number(status?.["pid"]));
        process.kill(pids[0]!, "SIGKILL");
        for (const session of [one, two]) {
          // oxlint-disable-next-line no-await-in-loop -- one session after the other
          expect((await afterLoss(session))["result"]).toBeDefined();
        }
        const next = await statusOf(socket);
        pids.push(Number(next?.["pid"]));
        expect(pids[1]).not.toBe(pids[0]);
        expect(next?.["connections"]).toHaveLength(2);
        expect(await Promise.all([one.end(), two.end()])).toEqual([0, 0]);
        expect(`${await one.stderr()}${await two.stderr()}`).toBe("");
      } finally {
        for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGKILL");
        for (const pid of pids) {
          // oxlint-disable-next-line no-await-in-loop -- its folder is removed afterwards
          await waitFor(() => !alive(pid));
        }
      }
    },
    { timeout: 120_000 },
  );
});
