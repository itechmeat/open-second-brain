/**
 * The adapter of a session log is decided from its head, not from its first
 * line: current Claude Code writes metadata lines first
 * (`session-owner`, `custom-title`, `tools-used`, `last-prompt`, `mode`,
 * `summary`), so a decision from the first line answered null for almost
 * every log of the last weeks. One table decides from a file's head, and one
 * test per call-site class shows the head reaching the consumer: the board's
 * enumeration, the turns reader, the session import and the SessionEnd
 * lifecycle path.
 *
 * Every fixture is synthetic, written to a temp folder each test removes; no
 * fixture holds a real path of this machine, an account id or a real
 * transcript.
 */
import { OWN_STORE } from "../../../helpers/own-store.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { defaultConfigPath, readDeviceId } from "../../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { configuredBoardStore } from "../../../../src/core/board/read.ts";
import { readSessionTurns } from "../../../../src/core/board/provenance.ts";
import {
  claudeLine,
  claudeMetadataLog,
  metadataLine,
  writeLog,
} from "../../board/fixtures/session-logs.ts";
import { MARKER } from "../../board/fixtures/capture-health.ts";
import { enumerateSessionLogs } from "../../../../src/core/board/session-logs.ts";
import { writeVaultPointer } from "../../../../src/core/brain/portability/pointer.ts";
import { gitSandbox, type GitSandbox } from "../../brain/git/fixtures/layouts.ts";
import { bootstrapBrain } from "../../../../src/core/install/init.ts";
import { captureSessionLifecycleEvent } from "../../../../src/core/brain/session-lifecycle.ts";
import { importSession } from "../../../../src/core/brain/sessions/import.ts";
import { readSessionDetectHead } from "../../../../src/core/paths/index.ts";
import { readRegularHeadBytes } from "../../../../src/core/fs/index.ts";
import { computeSessionHeadHash } from "../../../../src/core/brain/sessions/checkpoint.ts";
import { readFirstLine } from "../../../../src/core/brain/sessions/read-lines.ts";
import { codexAdapter } from "../../../../src/core/brain/sessions/codex.ts";
import {
  createSessionAdapterRegistry,
  detectAdapterFromHead,
} from "../../../../src/core/brain/sessions/registry.ts";
import {
  SESSION_DETECT_HEAD_BYTES,
  SESSION_DETECT_HEAD_LINES,
} from "../../../../src/core/paths/index.ts";
import { SESSION_RUNTIME_ID } from "../../../../src/core/runtime/host-facts.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { BOARD_HOST } from "../../../../src/core/install/board-host.ts";
import { stampReads, searchOperations } from "../../../helpers/search-ports.ts";
import { BOARD_FOLD } from "../../../helpers/board-topics.ts";

let tmp: string;
let sandbox: GitSandbox | undefined;
let env: StoreEnv | undefined;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-detect-head-"));
});

afterEach(() => {
  sandbox?.cleanup();
  sandbox = undefined;
  env?.cleanup();
  env = undefined;
  rmSync(tmp, { recursive: true, force: true });
});

/** Write `body` as the log at `name` under the temp folder; its path. */
function log(name: string, body: string): string {
  const path = join(tmp, name);
  writeFileSync(path, body, "utf8");
  return path;
}

/** One Claude message line, as text. */
function messageLine(session: string, cwd: string): string {
  return JSON.stringify(claudeLine(session, cwd, "please rename the button"));
}

/** One metadata line of a kind the host writes first, as text. */
function metadata(kind: string): string {
  return JSON.stringify({ type: kind, value: kind });
}

/** Kinds of metadata lines the host writes first, cycled. */
const metadataKinds = [
  "session-owner",
  "custom-title",
  "tools-used",
  "last-prompt",
  "mode",
  "summary",
];

/** `count` metadata lines of cycling kinds, as text lines. */
function metadataLines(count: number): string[] {
  return Array.from({ length: count }, (_, i) =>
    metadata(metadataKinds[i % metadataKinds.length]!),
  );
}

/** The adapter id the head of the log at `path` decides, or `null`. */
function adapterOf(path: string): string | null {
  return detectAdapterFromHead(readSessionDetectHead(path))?.id ?? null;
}

describe("the adapter is decided from the head", () => {
  test.each(["session-owner", "custom-title", "tools-used", "last-prompt", "mode", "summary"])(
    "a log opening with %s, then a message line within the head: claude",
    (kind: string) => {
      const path = log(
        `${kind}.jsonl`,
        [metadata(kind), messageLine("s-1", "/proj")].join("\n") + "\n",
      );
      expect(adapterOf(path)).toBe("claude");
    },
  );

  test("a log whose first line is a queue-operation line: claude", () => {
    const path = log(
      "queue-first.jsonl",
      [JSON.stringify({ type: "queue-operation", queue: [] }), messageLine("s-2", "/proj")].join(
        "\n",
      ) + "\n",
    );
    expect(adapterOf(path)).toBe("claude");
  });

  test("a log whose first line is a plain Claude message line: claude", () => {
    const path = log("message-first.jsonl", messageLine("s-3", "/proj") + "\n");
    expect(adapterOf(path)).toBe("claude");
  });

  test("metadata lines then a queue-operation line and no message line: claude", () => {
    const path = log(
      "metadata-queue.jsonl",
      [...metadataLines(3), JSON.stringify({ type: "queue-operation", queue: [] })].join("\n") +
        "\n",
    );
    expect(adapterOf(path)).toBe("claude");
  });

  test("a Codex log is codex, also when a later line looks like a Claude message", () => {
    const meta = {
      timestamp: "2026-11-01T00:00:00.000Z",
      type: "session_meta",
      payload: {
        id: "codex-head-1",
        timestamp: "2026-11-01T00:00:00.000Z",
        cwd: "/proj",
        originator: "codex_exec",
        cli_version: "0.129.0",
      },
    };
    const claudeShaped = {
      parentUuid: null,
      sessionId: "not-claude",
      entrypoint: "cli",
      type: "user",
      message: { role: "user", content: "text" },
    };
    const path = log(
      "codex.jsonl",
      [JSON.stringify(meta), JSON.stringify(claudeShaped)].join("\n") + "\n",
    );
    expect(adapterOf(path)).toBe("codex");
  });

  test("an arbitrary JSONL of 30 object lines without the shape, not JSON, and empty: null each", () => {
    const objects = log(
      "objects.jsonl",
      Array.from({ length: 30 }, (_, i) => JSON.stringify({ n: i })).join("\n") + "\n",
    );
    expect(adapterOf(objects)).toBeNull();
    const notJson = log("not-json.jsonl", "this file is not json\nat all\n");
    expect(adapterOf(notJson)).toBeNull();
    const empty = log("empty.jsonl", "");
    expect(adapterOf(empty)).toBeNull();
  });

  test("the bound holds: a first Claude-shaped line at line 21 decides nothing", () => {
    const path = log(
      "bound.jsonl",
      [...metadataLines(20), messageLine("s-4", "/proj")].join("\n") + "\n",
    );
    expect(adapterOf(path)).toBeNull();
    expect(SESSION_DETECT_HEAD_LINES).toBe(20);
  });
});

describe("the head reaches the consumer", () => {
  test("enumerateSessionLogs admits a linked project's log that starts with session-owner", async () => {
    const e = (env = makeStoreEnv("o2b-detect-head-enum-"));
    const sb = (sandbox = gitSandbox("o2b-detect-head-enum-"));
    const home = join(e.parent, "home");
    mkdirSync(home, { recursive: true });
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const path = claudeMetadataLog(home, "s-meta", cafe, 1);
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store: configuredBoardStore(OWN_STORE)!,
      host: { home, env: {} },
    });
    expect(found.logs.map((entry) => [entry.path, entry.runtime, entry.cwd])).toEqual([
      [path, SESSION_RUNTIME_ID.claudeCode, cafe],
    ]);
    expect(found.withheld).toBe(0);
  });
  test("readSessionTurns returns its turns", async () => {
    const home = join(tmp, "home");
    mkdirSync(home, { recursive: true });
    const path = claudeMetadataLog(home, "s-turns", "/proj", 1);
    const read = await readSessionTurns(path, BOARD_HOST.sessions);
    expect(read?.adapter).toBe("claude");
    expect(read?.turns.length).toBe(1);
    expect(read?.turns[0]?.text).toContain("rename the button");
  });

  test("the session import accepts a metadata-first log without --format", async () => {
    const vault = join(tmp, "vault");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    bootstrapBrain(vault);
    const home = join(tmp, "home2");
    mkdirSync(home, { recursive: true });
    const path = claudeMetadataLog(home, "s-import", "/proj", 1);
    const result = await importSession(vault, path, {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: "tester",
      now: new Date(),
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    expect(result.format).toBe("claude");
    expect(result.turns_scanned).toBe(1);
  });

  test("the SessionEnd path reads a metadata-first transcript path outside every declared root", async () => {
    const vault = join(tmp, "vault-end");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    bootstrapBrain(vault);
    const home = join(tmp, "home3");
    mkdirSync(home, { recursive: true });
    const transcript = claudeMetadataLog(home, "s-end", "/proj", 1);
    const result = await captureSessionLifecycleEvent(
      vault,
      {
        hook_event_name: "SessionEnd",
        session_id: "s-end",
        transcript_path: transcript,
        interrupted: true,
      },
      {
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
        protectToOwner: restrictToOwner,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: new Date(),
      },
    );
    expect(result.transcript_consumed).toBe(true);
  });
});

/** The first line the pre-head build read for the resume hash: `TextDecoder` over the whole file. */
function originMainFirstLine(path: string): string {
  const text = new TextDecoder().decode(readFileSync(path));
  const nl = text.indexOf("\n");
  return nl < 0 ? text : text.slice(0, nl);
}

/** A first line longer than the detection head's byte bound, as text. */
function longFirstLine(seed: string): string {
  return JSON.stringify({ pad: seed + "x".repeat(SESSION_DETECT_HEAD_BYTES) });
}

/** One Codex `session_meta` header line, as text. */
function codexHeader(session: string): string {
  return JSON.stringify({
    timestamp: "2026-11-01T00:00:00.000Z",
    type: "session_meta",
    payload: {
      id: session,
      timestamp: "2026-11-01T00:00:00.000Z",
      cwd: "/proj",
      originator: "codex_exec",
      cli_version: "0.129.0",
    },
  });
}

describe("the head is read in chunks and stops early", () => {
  /** Nineteen metadata lines then the Claude message line, so the head decides within twenty lines. */
  function metadataThenMessage(session: string): string {
    return [...metadataLines(19), messageLine(session, "/proj")].join("\n") + "\n";
  }

  test("a log of twenty short lines followed by two mebibytes reads at most one chunk", () => {
    const path = log(
      "chunk-bound.jsonl",
      metadataThenMessage("s-chunk") + "x".repeat(2 * 1024 * 1024) + "\n",
    );
    const read = readRegularHeadBytes(
      path,
      SESSION_DETECT_HEAD_BYTES + 1,
      SESSION_DETECT_HEAD_LINES,
    );
    expect(read).not.toBeNull();
    expect(read!.bytes.length).toBeLessThanOrEqual(64 * 1024);
    expect(read!.atEndOfFile).toBe(false);
    // The reading stopped early, and the head still decides.
    expect(adapterOf(path)).toBe("claude");
  });

  test("a short log states that its end was reached", () => {
    const path = log("chunk-short.jsonl", metadataThenMessage("s-short"));
    const read = readRegularHeadBytes(
      path,
      SESSION_DETECT_HEAD_BYTES + 1,
      SESSION_DETECT_HEAD_LINES,
    );
    expect(read?.atEndOfFile).toBe(true);
  });

  test("a multi-byte character split between two chunks decodes correctly", () => {
    // Three lines of exactly 64 KiB - 1 bytes together, so the first
    // chunk ends inside the three-byte ellipsis that opens the next line.
    // `{"type":"mode","value":"` is 24 characters and `"}` is 2.
    const jsonOfSize = (size: number) =>
      JSON.stringify({ type: "mode", value: "x".repeat(size - 26) });
    const lines = [jsonOfSize(21854), jsonOfSize(21839), jsonOfSize(21839)];
    const bytes = lines.map((line) => line.length + 1).reduce((a, b) => a + b, 0);
    expect(bytes).toBe(64 * 1024 - 1);
    const splitLine = JSON.stringify({ type: "mode", value: `\u2026${"y".repeat(200)}` });
    const path = log(
      "chunk-split.jsonl",
      [...lines, splitLine, messageLine("s-split", "/proj")].join("\n") +
        "\n" +
        "z".repeat(300_000),
    );
    const head = readSessionDetectHead(path);
    expect(head.length).toBe(6);
    expect(head[3]!.startsWith(`{"type":"mode","value":"\u2026`)).toBe(true);
    expect(adapterOf(path)).toBe("claude");
  });
});

describe("the head reader keeps the former first-line reader's cases", () => {
  test.each([
    ["short", messageLine("s-hash-1", "/proj")],
    ["with a byte order mark", `\uFEFF${messageLine("s-hash-2", "/proj")}`],
    [
      "longer than the detection bound",
      JSON.stringify({ pad: "x".repeat(SESSION_DETECT_HEAD_BYTES + 64) }),
    ],
  ])(
    "a log with a %s first line hashes the same on the former rule and now",
    async (_name, line) => {
      const path = log("hash.jsonl", `${line}\n${messageLine("s-hash", "/proj")}\n`);
      expect(computeSessionHeadHash(await readFirstLine(path))).toBe(
        computeSessionHeadHash(originMainFirstLine(path)),
      );
    },
  );

  test("two logs whose first lines both exceed the bound do not share a hash", async () => {
    const long = longFirstLine;
    const a = log("hash-a.jsonl", `${long("a")}\n${messageLine("s-a", "/proj")}\n`);
    const b = log("hash-b.jsonl", `${long("b")}\n${messageLine("s-b", "/proj")}\n`);
    // The detection head holds neither of these first lines, so a hash from
    // it would be the empty line's for both.
    expect(readSessionDetectHead(a)[0]).not.toBe(long("a"));
    expect(await readFirstLine(a)).not.toBe(await readFirstLine(b));
    expect(await readFirstLine(a)).toBe(originMainFirstLine(a));
    expect(await readFirstLine(b)).toBe(originMainFirstLine(b));
    expect(computeSessionHeadHash(await readFirstLine(a))).not.toBe(
      computeSessionHeadHash(await readFirstLine(b)),
    );
  });

  test.each(["claude", "codex", "grok", "hermes", "opencode"])(
    "a one-line %s log without a trailing newline is still detected",
    (adapter: string) => {
      const firstLine: Record<string, string> = {
        claude: messageLine("s-nl-1", "/proj"),
        codex: codexHeader("codex-nl"),
        grok: JSON.stringify({
          method: "session/update",
          params: { sessionId: "grok-nl", update: { sessionUpdate: "user-message" } },
        }),
        hermes: JSON.stringify({ role: "session_meta", tools: [] }),
        opencode: JSON.stringify({
          type: "session_meta",
          originator: "open-second-brain-opencode-plugin",
        }),
      };
      const path = log(`${adapter}-no-newline.jsonl`, firstLine[adapter]!);
      expect(adapterOf(path)).toBe(adapter);
    },
  );

  test("a path that does not exist gives an empty head and does not throw", () => {
    expect(readSessionDetectHead(join(tmp, "missing.jsonl"))).toEqual([]);
  });

  test("a directory gives an empty head and does not throw", () => {
    const dir = join(tmp, "a-directory");
    mkdirSync(dir);
    expect(readSessionDetectHead(dir)).toEqual([]);
  });

  test("a byte order mark is removed before the head is examined", () => {
    const claudeShaped = JSON.stringify({
      parentUuid: null,
      sessionId: "not-claude",
      entrypoint: "cli",
      type: "user",
      message: { role: "user", content: "text" },
    });
    const both = log(
      "bom-codex-claude.jsonl",
      [`\uFEFF${codexHeader("codex-bom")}`, claudeShaped].join("\n") + "\n",
    );
    expect(adapterOf(both)).toBe("codex");
    const alone = log("bom-codex.jsonl", `\uFEFF${codexHeader("codex-bom-2")}\n`);
    expect(adapterOf(alone)).toBe("codex");
  });

  /** A Claude message line padded to exactly `SESSION_DETECT_HEAD_BYTES` bytes. */
  function lineAtBound(session: string): string {
    const base = messageLine(session, "/proj");
    const pad = JSON.stringify({
      pad: "x".repeat(SESSION_DETECT_HEAD_BYTES),
      ...JSON.parse(base),
    });
    const excess = Buffer.byteLength(pad, "utf8") - SESSION_DETECT_HEAD_BYTES;
    return JSON.stringify({
      pad: "x".repeat(SESSION_DETECT_HEAD_BYTES - excess),
      ...JSON.parse(base),
    });
  }

  test("a single Claude line of exactly the bound, ending without a newline: claude", () => {
    // The file ends there, so nothing was cut: the line is complete.
    const line = lineAtBound("s-bound-1");
    expect(Buffer.byteLength(line, "utf8")).toBe(SESSION_DETECT_HEAD_BYTES);
    const path = log("bound-exact-no-newline.jsonl", line);
    expect(adapterOf(path)).toBe("claude");
  });

  test("a byte order mark before a line that runs past the bound: the cut line is dropped", () => {
    // The mark counts toward the bound: the line is cut even though, once
    // the mark is stripped, its text fits within the bound.
    const line = lineAtBound("s-bom-bound");
    const path = log("bom-past-bound.jsonl", `\uFEFF${line}`);
    expect(readSessionDetectHead(path)).toEqual([]);
  });

  test("the CRLF twin: a line of exactly the bound ended by CRLF is returned without its carriage return", () => {
    const line = lineAtBound("s-bound-crlf");
    expect(Buffer.byteLength(line, "utf8")).toBe(SESSION_DETECT_HEAD_BYTES);
    // The two terminator bytes both lie past the bound: the reader must
    // ask for both to see that the line ended.
    const path = log(
      "bound-exact-crlf.jsonl",
      `${line}\r\n${messageLine("s-more-crlf", "/proj")}\r\n`,
    );
    expect(readSessionDetectHead(path)).toEqual([line]);
    expect(adapterOf(path)).toBe("claude");
  });

  test("the CRLF twin: a line of exactly the bound that goes on returns no line", () => {
    const line = lineAtBound("s-bound-open");
    const path = log("bound-exact-open.jsonl", `${line}${messageLine("s-continues", "/proj")}\n`);
    expect(readSessionDetectHead(path)).toEqual([]);
  });

  test("the lookahead bytes hold the terminator only: a line one byte past the bound, then LF or CRLF, returns no line", () => {
    // Review round 1, finding 9: N + 1 content bytes and a newline fit in the N + 2 bytes
    // read, and used to be taken as a complete line - one byte past the stated bound.
    const line = lineAtBound("s-over-bound");
    const over = `${line} `;
    expect(Buffer.byteLength(over, "utf8")).toBe(SESSION_DETECT_HEAD_BYTES + 1);
    const lf = log("bound-over-lf.jsonl", `${over}\n${messageLine("s-after", "/proj")}\n`);
    expect(readSessionDetectHead(lf)).toEqual([]);
    const crlf = log("bound-over-crlf.jsonl", `${over}\r\n${messageLine("s-after", "/proj")}\r\n`);
    expect(readSessionDetectHead(crlf)).toEqual([]);
  });

  test("a line of exactly the bound, then a newline and a second line: claude", () => {
    const line = lineAtBound("s-bound-2");
    const path = log("bound-exact-plus.jsonl", `${line}\n${messageLine("s-more", "/proj")}\n`);
    expect(Buffer.byteLength(line, "utf8")).toBe(SESSION_DETECT_HEAD_BYTES);
    expect(adapterOf(path)).toBe("claude");
  });

  test("the Claude head scan answers only an adapter of the registry it was given", () => {
    const codexOnly = createSessionAdapterRegistry([codexAdapter]);
    const lines = [
      "{}",
      JSON.stringify({
        parentUuid: null,
        sessionId: "s-9",
        entrypoint: "cli",
        type: "user",
        message: { role: "user", content: "text" },
      }),
    ];
    expect(detectAdapterFromHead(lines, codexOnly)?.id ?? null).toBeNull();
    // The registry's own entry answers when its first-line rule matches.
    expect(detectAdapterFromHead([codexHeader("codex-only")], codexOnly)?.id).toBe("codex");
  });

  test("the recorded scan for the session id and cwd keeps its former bounds", async () => {
    const e = (env = makeStoreEnv("o2b-detect-head-record-"));
    const sb = (sandbox = gitSandbox("o2b-detect-head-record-"));
    const home = join(e.parent, "home");
    mkdirSync(home, { recursive: true });
    const cafe = sb.path("Café", true);
    writeVaultPointer(cafe, e.vault);
    const path = writeLog(
      join(home, ".claude", "projects", "-p", "s-deep.jsonl"),
      [
        { type: "queue-operation", queue: [] },
        ...Array.from({ length: 19 }, (_, i) =>
          metadataLine(metadataKinds[i % metadataKinds.length]!),
        ),
        claudeLine("s-deep", cafe, `please ${MARKER} rename the button`),
      ],
      1,
    );
    const found = await enumerateSessionLogs({
      ...BOARD_FOLD,
      boardHost: BOARD_HOST,
      vault: e.vault,
      store: configuredBoardStore(OWN_STORE)!,
      host: { home, env: {} },
    });
    expect(found.logs.map((entry) => [entry.path, entry.runtime, entry.cwd])).toEqual([
      [path, SESSION_RUNTIME_ID.claudeCode, cafe],
    ]);
    expect(found.withheld).toBe(0);
  });
});
