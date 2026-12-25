/**
 * The six promises of `core/brain/sessions`, in the order of its contract
 * page (`docs/modules/core/brain/sessions.md`), one `describe` each. Every
 * call reaches the module through its door and names its vault, its host
 * and its instant. Expected values come from the session fixtures and from
 * the logs the tests build, never from a name the door keeps private.
 *
 * The import ledger lies in the machine state of its vault, which the
 * state layout keeps in the vault folder or under the device state root,
 * and the door does not name its path. Discovery is therefore proved
 * read-only on both trees: the vault folder and the state root of this
 * test run, which the preload (`tests/setup.ts`) sets.
 */
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { describe, expect, test } from "bun:test";
import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";

import { DEFAULT_BRAIN_CONFIG_YAML } from "../../src/core/brain/config-template.ts";
import { brainDirs } from "../../src/core/brain/paths.ts";
import {
  detectAdapterFromHead,
  discoverSessions,
  discoveryGap,
  getAdapter,
  IMPORT_WRITE_MODE,
  importSession,
  minedPrompt,
  minedWords,
  shownLines,
  shownText,
  readSessionDetectHead,
  recordSessionImports,
  SessionImportError,
  sessionAdapterFormatChoices,
} from "../../src/core/brain/sessions/index.ts";
import type { SessionImportRecord } from "../../src/core/brain/sessions/index.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

const FIXTURES = resolve(import.meta.dir, "..", "fixtures", "sessions");
const FIXTURE_SUFFIX = "-minimal.jsonl";
const AUTO_CHOICE = "auto";
const CHOICE_SEPARATOR = "|";
const UNKNOWN_FORMAT = "no-such-format";
const AGENT = "sessions-promises";
const SIGNAL_PREFIX = "sig-";
const BRAIN_CONFIG_FILE = "_brain.yaml";
const JSON_EXTENSION = ".json";

/** The pinned instant, and its whole-second and calendar-day forms. */
const NOW = new Date("2026-08-16T12:34:56.789Z");
const NOW_SECOND = "2026-08-16T12:34:56Z";
const NOW_DAY = "2026-08-16";
/** A modification time far from the instant the log was written at. */
const TOUCHED = new Date("2030-01-01T00:00:00.000Z");

/** Where a host keeps Claude Code logs, below its home. */
const CLAUDE_ROOT = [".claude", "projects"] as const;
const PROJECT = "-srv-projects-sessions-promises";

/** The state root of this run, as the preload sets it per platform. */
const STATE_ROOT_ENV = process.platform === "win32" ? "LOCALAPPDATA" : "XDG_STATE_HOME";

/** Every registered format, one per minimal fixture log. */
const FORMATS = readdirSync(FIXTURES)
  .filter((name) => name.endsWith(FIXTURE_SUFFIX))
  .map((name) => name.slice(0, -FIXTURE_SUFFIX.length))
  .toSorted();

const fixtureLog = (format: string): string => join(FIXTURES, `${format}${FIXTURE_SUFFIX}`);

/** A vault laid out as `tests/core/brain.sessions.import.test.ts` lays it out. */
function freshVault(): string {
  const vault = mkTemp("o2b-sessions-promises-vault-");
  const dirs = brainDirs(vault);
  for (const dir of [
    dirs.brain,
    dirs.inbox,
    dirs.processed,
    dirs.preferences,
    dirs.retired,
    dirs.log,
    dirs.snapshots,
  ]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(join(dirs.brain, BRAIN_CONFIG_FILE), DEFAULT_BRAIN_CONFIG_YAML);
  return vault;
}

/** The lines of a Claude Code log whose one user turn carries a feedback marker. */
function markerLogText(topic: string): string {
  return [
    JSON.stringify({
      type: "queue-operation",
      timestamp: "2026-05-16T10:00:00.000Z",
      sessionId: topic,
    }),
    JSON.stringify({
      parentUuid: null,
      sessionId: topic,
      entrypoint: "sdk-cli",
      type: "user",
      message: {
        role: "user",
        content: `@o2b feedback negative topic=${topic} principle="Keep ${topic} explicit."`,
      },
      uuid: "u1",
      timestamp: "2026-05-16T10:00:01.000Z",
    }),
    "",
  ].join("\n");
}

/** Write a marker log into `dir` and return its path. */
function markerLog(dir: string, topic: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${topic}.jsonl`);
  writeFileSync(path, markerLogText(topic));
  return path;
}

/** A host whose only session store is the Claude Code root below `home`. */
function hostAt(home: string): { readonly home: string; readonly env: Record<string, string> } {
  return { home, env: {} };
}

const claudeProjectDir = (home: string): string => join(home, ...CLAUDE_ROOT, PROJECT);

/** Relative path to SHA-256 of every file below `root`; empty when `root` is absent. */
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(root)) return out;
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    out.set(relative(root, path), createHash("sha256").update(readFileSync(path)).digest("hex"));
  }
  return out;
}

const sortedEntries = (snap: Map<string, string>): Array<[string, string]> =>
  [...snap.entries()].toSorted(([a], [b]) => a.localeCompare(b));

function stateRoot(): string {
  const root = process.env[STATE_ROOT_ENV];
  if (root === undefined || root === "") throw new Error(`${STATE_ROOT_ENV} is not set`);
  return root;
}

function signalNames(vault: string): string[] {
  return readdirSync(brainDirs(vault).inbox).filter((name) => name.startsWith(SIGNAL_PREFIX));
}

/** Discover against `vault`, proving the sweep wrote nothing; the outstanding records. */
function discoverReadOnly(vault: string, home: string): ReadonlyArray<SessionImportRecord> {
  const before = [sortedEntries(snapshot(vault)), sortedEntries(snapshot(stateRoot()))];
  const gap = discoveryGap(discoverSessions(vault, { host: hostAt(home) }));
  const after = [sortedEntries(snapshot(vault)), sortedEntries(snapshot(stateRoot()))];
  expect(after).toEqual(before);
  return gap;
}

const gapPaths = (gap: ReadonlyArray<SessionImportRecord>): string[] =>
  gap.map((record) => record.path).toSorted();

describe("1. A log's format is decided by its content", () => {
  test("the head of each fixture log chooses the adapter of its format", () => {
    expect(FORMATS.length).toBe(5);
    for (const format of FORMATS) {
      const adapter = detectAdapterFromHead(readSessionDetectHead(fixtureLog(format)));
      expect([format, adapter?.id]).toEqual([format, format]);
    }
  });

  test("the format choices are auto followed by exactly the registered formats", () => {
    const [first, ...rest] = sessionAdapterFormatChoices().split(CHOICE_SEPARATOR);
    expect(first).toBe(AUTO_CHOICE);
    expect(rest.toSorted()).toEqual(FORMATS);
  });

  test("a head of unrelated JSON gives no adapter", () => {
    const path = join(mkTemp("o2b-sessions-promises-unrelated-"), "unrelated.jsonl");
    writeFileSync(path, '{"foo":"bar"}\n{"baz":1}\n');
    expect(detectAdapterFromHead(readSessionDetectHead(path))).toBeNull();
  });

  test("an unregistered format id fails and names every registered format", () => {
    let message = "";
    try {
      getAdapter(UNKNOWN_FORMAT);
    } catch (err) {
      message = (err as Error).message;
    }
    for (const format of FORMATS)
      expect([format, message.includes(format)]).toEqual([format, true]);
  });

  test("importing a log of no registered format fails and leaves the vault unchanged", async () => {
    const vault = freshVault();
    const path = join(mkTemp("o2b-sessions-promises-junk-"), "junk.jsonl");
    writeFileSync(path, '{"foo":"bar"}\n');
    const before = sortedEntries(snapshot(vault));
    let caught: unknown;
    try {
      await importSession(vault, path, {
        policy: testRulePolicy,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: AGENT,
        now: NOW,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(SessionImportError);
    expect(sortedEntries(snapshot(vault))).toEqual(before);
  });
});

describe("2. The detection head holds whole lines of a regular file", () => {
  test("a directory and a missing path give an empty head", () => {
    const dir = mkTemp("o2b-sessions-promises-head-");
    expect(readSessionDetectHead(dir)).toEqual([]);
    expect(readSessionDetectHead(join(dir, "missing.jsonl"))).toEqual([]);
  });

  test("a final line without a newline is in the head", () => {
    const lines = ['{"first":1}', '{"last":2}'];
    const path = join(mkTemp("o2b-sessions-promises-head-"), "open.jsonl");
    writeFileSync(path, lines.join("\n"));
    expect(readSessionDetectHead(path)).toEqual(lines);
  });
});

describe("3. An import is idempotent and a dry run writes nothing", () => {
  test("a second applied run creates nothing and reports the first run's signals as deduplicated", async () => {
    const vault = freshVault();
    const log = markerLog(mkTemp("o2b-sessions-promises-logs-"), "idempotent-import");
    const first = await importSession(vault, log, {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: AGENT,
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    expect(first.signals_created).toBeGreaterThan(0);
    expect(signalNames(vault).length).toBe(first.signals_created);
    const second = await importSession(vault, log, {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: AGENT,
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    expect([second.signals_created, second.signals_deduped]).toEqual([0, first.signals_created]);
    expect(signalNames(vault).length).toBe(first.signals_created);
  });

  test("a dry run into a fresh vault reports its counters and leaves every file byte-identical", async () => {
    const log = markerLog(mkTemp("o2b-sessions-promises-logs-"), "dry-run-import");
    const applied = await importSession(freshVault(), log, {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: AGENT,
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    const vault = freshVault();
    const before = sortedEntries(snapshot(vault));
    const dry = await importSession(vault, log, {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: AGENT,
      dryRun: true,
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    expect(sortedEntries(snapshot(vault))).toEqual(before);
    expect([dry.write_mode, dry.signals_created, dry.signals_withheld]).toEqual([
      IMPORT_WRITE_MODE.dryRun,
      0,
      applied.signals_created,
    ]);
  });
});

describe("4. Discovery judges by content and writes nothing", () => {
  test("a log is outstanding until recorded, stays imported when touched, and returns when changed", () => {
    const vault = freshVault();
    const home = mkTemp("o2b-sessions-promises-home-");
    const log = markerLog(claudeProjectDir(home), "discovered-log");

    const outstanding = discoverReadOnly(vault, home);
    expect(gapPaths(outstanding)).toEqual([log]);

    recordSessionImports(vault, outstanding, NOW, hostAt(home));
    expect(gapPaths(discoverReadOnly(vault, home))).toEqual([]);

    utimesSync(log, TOUCHED, TOUCHED);
    expect(gapPaths(discoverReadOnly(vault, home))).toEqual([]);

    appendFileSync(log, `${JSON.stringify({ type: "queue-operation", sessionId: "more" })}\n`);
    expect(gapPaths(discoverReadOnly(vault, home))).toEqual([log]);
  });
});

describe("5. Vaults do not affect each other", () => {
  test("imports and records alternated between two vaults reflect only each vault's own operations", async () => {
    const home = mkTemp("o2b-sessions-promises-home-");
    const first = markerLog(claudeProjectDir(home), "first-log");
    const second = markerLog(claudeProjectDir(home), "second-log");
    const vaultA = freshVault();
    const vaultB = freshVault();
    const both = [first, second].toSorted();

    const importAndRecord = async (vault: string, log: string): Promise<number> => {
      const result = await importSession(vault, log, {
        policy: testRulePolicy,
        configPath: defaultConfigPath(),
        env: process.env,
        agent: AGENT,
        now: NOW,
        platformDirsEnv: processDirsEnv(),
        readDeviceId,
      });
      const record = discoverReadOnly(vault, home).filter((r) => r.path === log);
      expect(record.length).toBe(1);
      recordSessionImports(vault, record, NOW, hostAt(home));
      return result.signals_created;
    };
    const state = (vault: string): [number, string[]] => [
      signalNames(vault).length,
      gapPaths(discoverReadOnly(vault, home)),
    ];

    expect([state(vaultA), state(vaultB)]).toEqual([
      [0, both],
      [0, both],
    ]);

    const a1 = await importAndRecord(vaultA, first);
    expect(a1).toBeGreaterThan(0);
    expect([state(vaultA), state(vaultB)]).toEqual([
      [a1, [second]],
      [0, both],
    ]);

    const b1 = await importAndRecord(vaultB, second);
    expect(b1).toBeGreaterThan(0);
    expect([state(vaultA), state(vaultB)]).toEqual([
      [a1, [second]],
      [b1, [first]],
    ]);

    const a2 = await importAndRecord(vaultA, second);
    expect(a2).toBe(b1);
    expect([state(vaultA), state(vaultB)]).toEqual([
      [a1 + a2, []],
      [b1, [first]],
    ]);
  });
});

describe("6. only the person's words are mined", () => {
  const link = (name: string): string => `https://${name}.example/a`;

  test("a host block, an inserted turn and a brief give nothing; the typed text is read with its secrets hidden", () => {
    const block = `<system-reminder>\nsee ${link("host")}\n</system-reminder>`;
    expect(minedWords({ role: "user", text: `see ${link("mine")}\n${block}` })).toBe(
      `see ${link("mine")}\n`,
    );
    expect(minedPrompt(block)).toBeNull();
    expect(minedWords({ role: "user", text: link("host"), inserted: true })).toBeNull();
    expect(minedWords({ role: "user", text: link("host"), sidechain: true })).toBeNull();
    expect(minedPrompt("password=example-value and tabs")).toBe("password=***REDACTED*** and tabs");
  });

  test("an import writes what the person typed and nothing of the host's", async () => {
    const vault = freshVault();
    const log = join(mkTemp("o2b-sessions-promises-logs-"), "words.jsonl");
    const row = { parentUuid: null, sessionId: "words", entrypoint: "cli", type: "user" };
    const text = `see ${link("mine")}\n<system-reminder>\nsee ${link("host")}\n</system-reminder>`;
    writeFileSync(
      log,
      `${JSON.stringify({ ...row, uuid: "u-0", message: { role: "user", content: text } })}\n`,
    );
    const result = await importSession(vault, log, {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: AGENT,
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    expect(result.facts_extracted).toBe(1);
    const written = signalNames(vault)
      .map((name) => readFileSync(join(brainDirs(vault).inbox, name), "utf8"))
      .join("\n");
    expect(written).toContain(link("mine"));
    expect(written).not.toContain(link("host"));
  });
});

describe("the pinned instant", () => {
  test("an applied import stamps its signals at the whole second and calendar day of `now`", async () => {
    const vault = freshVault();
    const log = markerLog(mkTemp("o2b-sessions-promises-logs-"), "pinned-instant");
    const result = await importSession(vault, log, {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: AGENT,
      now: NOW,
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });
    const names = signalNames(vault);
    expect(names.length).toBe(result.signals_created);
    for (const name of names) {
      expect(name.startsWith(`${SIGNAL_PREFIX}${NOW_DAY}`)).toBe(true);
      const text = readFileSync(join(brainDirs(vault).inbox, name), "utf8");
      expect(text).toMatch(new RegExp(`^created_at: "?${NOW_SECOND}"?$`, "m"));
    }
  });

  test("a ledger record stamps the whole second of `now`", () => {
    const vault = freshVault();
    const home = mkTemp("o2b-sessions-promises-home-");
    const log = markerLog(claudeProjectDir(home), "pinned-ledger");
    const records = discoverReadOnly(vault, home);
    const roots = [vault, stateRoot()];
    const before = roots.map(snapshot);
    recordSessionImports(vault, records, NOW, hostAt(home));
    const stamps = roots.flatMap((root, index) => {
      const after = snapshot(root);
      return [...after.keys()]
        .filter(
          (path) => path.endsWith(JSON_EXTENSION) && before[index]!.get(path) !== after.get(path),
        )
        .flatMap((path) => {
          const parsed: unknown = JSON.parse(readFileSync(join(root, path), "utf8"));
          const entries = (parsed as { entries?: Record<string, { imported_at?: string }> })
            .entries;
          return entries?.[log] === undefined ? [] : [entries[log]!.imported_at];
        });
    });
    expect(stamps).toEqual([NOW_SECOND]);
  });
});

describe("7. a card shows only lines that need no hiding", () => {
  const nothingLeftOut = (): boolean => false;
  const said = (text: string) => ({ role: "user", text }) as const;

  test("each line in the parts its private regions leave, one with a secret left out whole", () => {
    const text = [
      "<system-reminder>\nfrom the host\n</system-reminder>fix <private>the hidden</private> the port",
      "password: example-value and more",
      "then <private>two",
      "lines</private> the tests",
    ].join("\n");
    expect(shownLines(said(text), nothingLeftOut)).toEqual([
      ["fix ", " the port"],
      ["then ", " the tests"],
    ]);
  });

  test("a line that is hidden in one place is shown in none", () => {
    const text = "password=\nexample-value\nfix the port\nexample-value\nfix the port";
    expect(shownLines(said(text), nothingLeftOut)).toEqual([
      ["password="],
      ["fix the port"],
      ["fix the port"],
    ]);
  });

  test("a turn nobody typed and a message the boundary leaves out show nothing", () => {
    const text = "fix the port";
    expect(shownLines(said(text), nothingLeftOut)).toEqual([["fix the port"]]);
    for (const mark of [{ inserted: true }, { sidechain: true }, { agentId: "a-1" }] as const) {
      expect(shownLines({ ...said(text), ...mark }, nothingLeftOut)).toEqual([]);
    }
    expect(shownLines({ role: "assistant", text }, nothingLeftOut)).toEqual([]);
    // The boundary is asked about the text as it was received.
    const received = `${text}\n<system-reminder>host</system-reminder>`;
    expect(shownLines(said(received), (asked) => asked === received)).toEqual([]);
  });

  test("a text shown beside a request loses its secrets and its private regions", () => {
    expect(shownText("fix the port")).toBe("fix the port");
    const shown = shownText("fix password: example-value <private>the hidden</private>");
    expect(shown).toStartWith("fix ");
    expect(shown).not.toContain("example-value");
    expect(shown).not.toContain("the hidden");
  });
});
