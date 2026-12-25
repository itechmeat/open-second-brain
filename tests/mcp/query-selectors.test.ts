/**
 * `brain_query` over several memories by id, and over more than one
 * selector in a call.
 *
 * The rows of `ids` are held against the read of each id alone, and the
 * answer of a call with several selectors against the answers of its
 * selectors sent alone, for a caller of each reach and with and without an
 * owner scope. The answers a call with one selector had before `ids`
 * existed are recorded at the end of the file.
 */
import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import * as fc from "fast-check";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { brainConfigPath, brainDirs } from "../../src/core/brain/paths.ts";
import { BRAIN_PREFERENCE_STATUS } from "../../src/core/brain/types.ts";
import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
import {
  BRAIN_LOG_EVENT_KIND,
  REMOTE_DENY_VISIBILITY_TOKEN,
  TRANSPORT_REACH,
  type TransportReach,
} from "../../src/core/paths/index.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv, restrictToOwner } from "../../src/core/runtime/index.ts";
import { INVALID_PARAMS } from "../../src/core/serving/index.ts";
import { pickSelector } from "../../src/mcp/coerce.ts";
import { assertKnownArguments } from "../../src/mcp/argument-guard.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { buildToolTable, findTool } from "../../src/mcp/tools.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";

// The laws read a brain on disk a few hundred times, slow on a loaded machine.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const SEED = 20261225;
const TOPIC = "lattice";
const SCOPE = "ada";

const { writeSignal, writePreference, moveToRetired } = await openRules().groups(
  "signals",
  "preferences",
);

const mkTemp = tempDirs();
pinHome("o2b-query-selectors-home-");

type Args = Record<string, unknown>;
type Answer = Record<string, unknown>;
interface Caller {
  readonly reach: TransportReach;
  readonly scope?: string;
}

const CALLERS: ReadonlyArray<Caller> = [
  { reach: TRANSPORT_REACH.local },
  { reach: TRANSPORT_REACH.remote },
  { reach: TRANSPORT_REACH.local, scope: SCOPE },
];

let vault: string;

function pref(slug: string, fields: { topic?: string; owner?: string; expires?: string } = {}) {
  return writePreference(
    vault,
    {
      slug,
      topic: fields.topic ?? slug,
      principle: `Principle of ${slug}`,
      created_at: "2026-05-01T00:00:00Z",
      unconfirmed_until: "2026-05-08T00:00:00Z",
      status: BRAIN_PREFERENCE_STATUS.confirmed,
      evidenced_by: [`[[sig-2026-05-01-${slug}]]`],
      confirmed_at: "2026-05-02T00:00:00Z",
      ...(fields.owner === undefined ? {} : { owner: fields.owner }),
      ...(fields.expires === undefined ? {} : { expiration_date: fields.expires }),
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() },
  ).path;
}

function sig(slug: string, day: string, fields: { topic?: string; expires?: string } = {}) {
  return writeSignal(
    vault,
    {
      topic: fields.topic ?? TOPIC,
      signal: "positive",
      agent: "tester",
      principle: `Principle of ${slug}`,
      created_at: `2026-05-${day}T00:00:00Z`,
      date: "2026-05-01",
      slug,
      ...(fields.expires === undefined ? {} : { expiration_date: fields.expires }),
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  ).path;
}

/** Add one line to the front matter of the page at `path`. */
function addField(path: string, line: string): void {
  const text = readFileSync(path, "utf8");
  const end = text.indexOf("\n---", 3);
  writeFileSync(path, `${text.slice(0, end)}\n${line}${text.slice(end)}`);
}

const reserve = (path: string): void =>
  addField(path, `visibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]`);

function applied(slug: string, minute: number): void {
  appendLogEvent(
    vault,
    {
      timestamp: `2026-05-04T00:0${minute}:00Z`,
      eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
      body: { preference: `[[pref-${slug}]]`, result: "applied" },
    },
    { deviceId: "" },
  );
}

/** Ids by what a caller finds under them. */
const PREF = `pref-${TOPIC}`;
const PREF_RESERVED = "pref-reserved";
const PREF_OWNED = "pref-owned";
const PREF_LAPSED = "pref-lapsed";
const PREF_DAMAGED = "pref-damaged";
const PREF_ABSENT = "pref-never-written";
const RETIRED = "ret-former";
const SIG = "sig-2026-05-01-one";
const SIG_PROCESSED = "sig-2026-05-01-processed";
const SIG_LAPSED = "sig-2026-05-01-lapsed";
const SIG_RESERVED = "sig-2026-05-01-reserved";
const SIG_CORRECTED = "sig-2026-05-01-corrected";
const SIG_DAMAGED = "sig-2026-05-01-damaged";
const SIG_ABSENT = "sig-2026-05-01-never-written";

const IDS: ReadonlyArray<string> = [
  PREF,
  PREF_RESERVED,
  PREF_OWNED,
  PREF_LAPSED,
  PREF_DAMAGED,
  PREF_ABSENT,
  RETIRED,
  "pref-former",
  SIG,
  SIG_PROCESSED,
  SIG_LAPSED,
  SIG_RESERVED,
  SIG_CORRECTED,
  SIG_DAMAGED,
  SIG_ABSENT,
  "pref-../../outside",
  "sig-../preferences/pref-lattice",
  "lattice",
  "",
];

beforeAll(() => {
  vault = mkTemp("o2b-query-selectors-vault-");
  const dirs = brainDirs(vault);
  for (const dir of [dirs.preferences, dirs.retired, dirs.inbox, dirs.processed, dirs.log]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(
    brainConfigPath(vault),
    "schema_version: 1\nguardrails:\n  owner_scoped_facts: true\n",
  );
  pref(TOPIC);
  reserve(pref("reserved"));
  pref("owned", { owner: "grace" });
  pref("lapsed", { expires: "2026-06-01" });
  writeFileSync(pref("damaged"), "no front matter\n");
  moveToRetired(vault, pref("former"), "stale-no-evidence", {
    now: new Date("2026-05-20T00:00:00Z"),
    retired_by: "[[Brain/log/2026-05-20]]",
  });
  // The first page of its topic belongs to another owner, the second to nobody.
  pref("shared-a", { topic: "shared", owner: "grace" });
  pref("shared-b", { topic: "shared" });
  sig("one", "01");
  const processed = sig("processed", "02");
  writeFileSync(join(dirs.processed, `${SIG_PROCESSED}.md`), readFileSync(processed));
  rmSync(processed);
  sig("lapsed", "03", { expires: "2026-06-01" });
  reserve(sig("reserved", "04"));
  addField(sig("corrected", "05"), "_status: tombstoned");
  writeFileSync(sig("damaged", "06"), "no front matter\n");
  sig("lonely", "07", { topic: "reserved" });
  for (const [index, slug] of [TOPIC, "reserved", "former", TOPIC].entries()) applied(slug, index);
  applied("owned", 1);
});

const query = findTool(buildToolTable("full"), "brain_query");

function contextOf(caller: Caller): ServerContext {
  return {
    protectToOwner: restrictToOwner,
    vault,
    configPath: join(vault, "config.yaml"),
    repoRoot: null,
    reach: caller.reach,
  };
}

async function ask(caller: Caller, args: Args): Promise<Answer> {
  const scoped = caller.scope === undefined ? args : { ...args, agent_scope: caller.scope };
  assertKnownArguments(query, scoped);
  return (await query.handler(contextOf(caller), scoped)) as Answer;
}

/** What a call answers, or the message it is refused with. */
async function outcome(caller: Caller, args: Args): Promise<Answer | string> {
  try {
    return await ask(caller, args);
  } catch (error) {
    return (error as Error).message;
  }
}

const rowsOf = (answer: Answer): Answer[] => answer["items"] as Answer[];

const LOCAL: Caller = CALLERS[0]!;
const REMOTE: Caller = CALLERS[1]!;
const SCOPED: Caller = CALLERS[2]!;

/** The row the read of `id` alone makes: the oracle of the first law. */
async function singleRow(caller: Caller, id: string): Promise<Answer> {
  if (!id.startsWith("sig-")) {
    const alone = id === "" ? "" : await outcome(caller, { preference: id });
    if (typeof alone !== "string") {
      return { id, found: true, preference: alone["preference"], evidence: alone["evidence"] };
    }
  } else {
    const topic = await ask(caller, { topic: TOPIC, show_expired: true });
    const signal = (topic["signals"] as Answer[]).find((row) => row["id"] === id);
    if (signal !== undefined) return { id, found: true, signal };
  }
  const damaged = id === PREF_DAMAGED || id === SIG_DAMAGED;
  return damaged && caller.scope === undefined
    ? { id, found: false, reason: "unparseable" }
    : { id, found: false };
}

describe("memories by id", () => {
  test("a preference and a signal are two rows, the first equal to its single read", async () => {
    const answer = await ask(LOCAL, { ids: [PREF, SIG] });
    const { mode: _mode, ...alone } = await ask(LOCAL, { preference: PREF });
    expect(answer["mode"]).toBe("ids");
    expect(rowsOf(answer).map((row) => [row["id"], row["found"]])).toEqual([
      [PREF, true],
      [SIG, true],
    ]);
    expect(rowsOf(answer)[0]).toEqual({ id: PREF, found: true, ...alone });
    expect(alone["evidence"]).toHaveLength(2);
    expect(answer).not.toHaveProperty("selector");
  });

  test("twenty ids are answered and one more is refused with the limit", async () => {
    const twenty = Array.from({ length: 20 }, () => SIG);
    expect(rowsOf(await ask(LOCAL, { ids: twenty }))).toHaveLength(20);
    expect(await outcome(LOCAL, { ids: [...twenty, SIG] })).toMatch(/'ids'.*\b20\b/);
  });

  test("an item that is no text refuses the call", async () => {
    expect(await outcome(LOCAL, { ids: [PREF, 7] })).toMatch(/'ids' must be a list of strings/);
  });

  test("a hidden one is the row of an id that never existed, between two answered", async () => {
    for (const [caller, hidden] of [
      [REMOTE, PREF_RESERVED],
      [REMOTE, SIG_RESERVED],
      [SCOPED, PREF_OWNED],
      [SCOPED, PREF_DAMAGED],
    ] as const) {
      const rows = rowsOf(await ask(caller, { ids: [PREF, hidden, SIG] }));
      const absent = rowsOf(await ask(caller, { ids: [PREF, PREF_ABSENT, SIG] }));
      expect(rows.map((row) => row["found"])).toEqual([true, false, true]);
      expect(JSON.stringify(rows).replaceAll(hidden, "ID")).toBe(
        JSON.stringify(absent).replaceAll(PREF_ABSENT, "ID"),
      );
      expect(rowsOf(await ask(LOCAL, { ids: [hidden] }))[0]).not.toEqual({
        id: hidden,
        found: false,
      });
    }
  });

  test("a reserved page that is damaged is a plain miss below local reach", async () => {
    const path = join(brainDirs(vault).inbox, "sig-2026-05-01-both.md");
    writeFileSync(
      path,
      `---\nkind: other\nvisibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]\n---\ntext\n`,
    );
    const ids = ["sig-2026-05-01-both"];
    expect(rowsOf(await ask(REMOTE, { ids }))).toEqual([{ id: ids[0], found: false }]);
    expect(rowsOf(await ask(LOCAL, { ids }))).toEqual([
      { id: ids[0], found: false, reason: "unparseable" },
    ]);
  });

  test("a signal page that holds the id of another signal is not found under its name", async () => {
    const renamed = "sig-2026-05-01-renamed";
    const { inbox, processed } = brainDirs(vault);
    const page = join(processed, `${renamed}.md`);
    writeFileSync(page, readFileSync(join(inbox, `${SIG}.md`)));
    const rows = rowsOf(await ask(LOCAL, { ids: [renamed, SIG] }));
    // The other tests read the same brain.
    rmSync(page);
    expect(rows).toMatchObject([
      { id: renamed, found: false },
      { id: SIG, found: true, signal: { id: SIG } },
    ]);
  });

  test.each([
    ["damaged", "no front matter\n"],
    ["corrected", "---\n_status: tombstoned\n---\n"],
  ])("behind a %s page of its name a private signal stays withheld", async (_, open) => {
    const { inbox, processed } = brainDirs(vault);
    const pages = [inbox, processed].map((dir) => join(dir, "sig-2026-05-01-twice.md"));
    writeFileSync(pages[0]!, open);
    writeFileSync(
      pages[1]!,
      readFileSync(join(inbox, `${SIG_RESERVED}.md`), "utf8")
        .replaceAll(SIG_RESERVED, "sig-2026-05-01-twice")
        .replaceAll("Principle of", "Hushed words of"),
    );
    const byId = JSON.stringify(await ask(REMOTE, { ids: ["sig-2026-05-01-twice"] }));
    const byTopic = JSON.stringify(await ask(REMOTE, { topic: TOPIC }));
    const here = JSON.stringify(await ask(LOCAL, { topic: TOPIC }));
    // The other tests read the same brain.
    for (const page of pages) rmSync(page);
    expect(byId).toContain('"found":false');
    expect(byId + byTopic).not.toContain("Hushed");
    expect(here).toContain("Hushed");
  });

  test("a private page is judged by its own path, whatever its id resolves to", async () => {
    const { inbox, preferences } = brainDirs(vault);
    const made: string[] = [];
    const put = (path: string, text: string) => {
      writeFileSync(path, text);
      made.push(path);
    };
    const answers: Answer[] = [];
    for (const [dir, id] of [
      [inbox, SIG_RESERVED],
      [preferences, PREF_RESERVED],
    ] as const) {
      // An id that ends like a file name names an open note of the vault, too.
      const text = readFileSync(join(dir, `${id}.md`), "utf8").replaceAll(id, `${id}.md`);
      put(join(dir, `${id}.md.md`), text.replaceAll("Principle of", "Hushed words of"));
      for (const note of [id, id.replace("pref-", "ret-")])
        put(join(vault, `${note}.md`), "Open\n");
      answers.push(
        await ask(REMOTE, { ids: [`${id}.md`] }),
        await ask(LOCAL, { ids: [`${id}.md`] }),
      );
    }
    const single = await outcome(REMOTE, { preference: `${PREF_RESERVED}.md` });
    const byTopic = await outcome(REMOTE, { topic: "reserved" });
    // The other tests read the same brain.
    for (const page of new Set(made)) rmSync(page);
    const found = answers.map((answer) => (answer["items"] as Answer[])[0]!["found"]);
    expect(found).toEqual([false, true, false, true]);
    expect(single).toContain("no preference or retired entry found");
    expect(byTopic).toMatchObject({ mode: "topic", preference: null });
  });

  test("a topic leaves out an open page that shares the id of a private one", async () => {
    const { inbox, processed, preferences } = brainDirs(vault);
    const made: string[] = [];
    const put = (path: string, text: string) => {
      writeFileSync(path, text);
      made.push(path);
    };
    const opened = (text: string) =>
      text
        .replaceAll(REMOTE_DENY_VISIBILITY_TOKEN, "public")
        .replaceAll("Principle of", "Open words of");
    const signal = readFileSync(join(inbox, `${SIG_RESERVED}.md`), "utf8");
    put(join(processed, `${SIG_RESERVED}.md`), opened(signal));
    // The same pair under an id that also names an open note of the vault.
    const dotted = signal.replaceAll(SIG_RESERVED, "sig-2026-05-01-dot.md");
    put(join(inbox, "sig-2026-05-01-dot.md.md"), dotted);
    put(join(processed, "sig-2026-05-01-dot.md.md"), opened(dotted));
    put(join(vault, "sig-2026-05-01-dot.md"), "Open\n");
    const rule = readFileSync(join(preferences, `${PREF_RESERVED}.md`), "utf8");
    put(join(preferences, "pref-door.md"), opened(rule));
    const byTopic = [
      await outcome(REMOTE, { topic: TOPIC }),
      await outcome(REMOTE, { topic: "reserved" }),
    ];
    const [signals, rules] = byTopic.map((answer) => JSON.stringify(answer));
    // The other tests read the same brain.
    for (const page of made) rmSync(page);
    // Both are answers, not refusals, which would hold no words either.
    expect(byTopic).toMatchObject([{ mode: "topic" }, { mode: "topic" }]);
    // Their text would be shaped for the private page.
    expect(`${signals}${rules}`).not.toContain("Open words of");
    expect(`${signals}${rules}`).not.toContain("Principle of reserved");
  });

  test("a lapsed signal and a processed one are found, a corrected one is not", async () => {
    const rows = rowsOf(await ask(LOCAL, { ids: [SIG_LAPSED, SIG_PROCESSED, SIG_CORRECTED] }));
    expect(rows.map((row) => row["found"])).toEqual([true, true, false]);
    expect((rows[0]!["signal"] as Answer)["expiration_date"]).toBe("2026-06-01");
  });

  test("law: each row is the single read of its id, in the asked order", async () => {
    const single = new Map<string, Answer>();
    for (const [index, caller] of CALLERS.entries()) {
      for (const id of IDS) single.set(`${index} ${id}`, await singleRow(caller, id));
    }
    const found = [...single.values()].filter((row) => row["found"] === true).length;
    expect(found).toBeGreaterThan(CALLERS.length * 5);
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: CALLERS.length - 1 }),
        fc.array(fc.constantFrom(...IDS), { minLength: 1, maxLength: 20 }),
        async (index, ids) => {
          const answer = await ask(CALLERS[index]!, { ids });
          expect(answer).toEqual({
            mode: "ids",
            items: ids.map((id) => single.get(`${index} ${id}`)),
          });
        },
      ),
      { numRuns: 120, seed: SEED },
    );
  });
});

describe("the narrowest selector that finds something", () => {
  const SINCE = "2026-05-04T00:00:00.000Z";

  test("three at once: the preference is answered and names the others", async () => {
    const answer = await ask(LOCAL, { preference: PREF, topic: TOPIC, since: SINCE });
    expect(answer).toEqual({
      ...(await ask(LOCAL, { preference: PREF })),
      selector: {
        applied: "preference",
        ignored: [
          { name: "topic", reason: "lower_precedence" },
          { name: "since", reason: "lower_precedence" },
        ],
      },
    });
  });

  test("an unknown and a hidden preference are passed over in the same words", async () => {
    const answers = [];
    for (const preference of [PREF_ABSENT, PREF_RESERVED]) {
      answers.push(await ask(REMOTE, { preference, topic: TOPIC }));
    }
    expect(answers[0]).toEqual({
      ...(await ask(REMOTE, { topic: TOPIC })),
      selector: { applied: "topic", ignored: [{ name: "preference", reason: "not_found" }] },
    });
    expect(JSON.stringify(answers[1])).toBe(JSON.stringify(answers[0]));
  });

  test("nothing found: the first answers alone, a preference with its refusal", async () => {
    expect(await outcome(LOCAL, { preference: PREF_ABSENT, topic: "nothing" })).toBe(
      (await outcome(LOCAL, { preference: PREF_ABSENT })) as string,
    );
    expect(await ask(LOCAL, { ids: [SIG_ABSENT], topic: "nothing" })).toEqual({
      ...(await ask(LOCAL, { ids: [SIG_ABSENT] })),
      selector: { applied: "ids", ignored: [{ name: "topic", reason: "not_found" }] },
    });
  });

  test("a damaged page of the preference ends the call with the error of its read", async () => {
    const alone = await outcome(LOCAL, { preference: PREF_DAMAGED });
    expect(typeof alone).toBe("string");
    expect(await outcome(LOCAL, { preference: PREF_DAMAGED, topic: TOPIC })).toBe(alone as string);
  });

  test("under an owner scope a damaged page is passed over as an unknown one", async () => {
    for (const rest of [{}, { topic: TOPIC }]) {
      const damaged = await outcome(SCOPED, { preference: PREF_DAMAGED, ...rest });
      const absent = await outcome(SCOPED, { preference: PREF_ABSENT, ...rest });
      expect(JSON.stringify(damaged).replaceAll(PREF_DAMAGED, "ID")).toBe(
        JSON.stringify(absent).replaceAll(PREF_ABSENT, "ID"),
      );
    }
    expect(await ask(SCOPED, { preference: PREF_DAMAGED, topic: TOPIC })).toMatchObject({
      mode: "topic",
    });
  });

  test("the arguments of a topic are named with it, and refused without it", async () => {
    const extras = { at: "2026-05-10", show_expired: true };
    const answer = await ask(LOCAL, { preference: PREF, topic: TOPIC, since: SINCE, ...extras });
    expect((answer["selector"] as Answer)["ignored"]).toEqual([
      { name: "topic", reason: "lower_precedence", arguments: ["at", "show_expired"] },
      { name: "since", reason: "lower_precedence" },
    ]);
    for (const extra of [{ show_expired: true }, { at: "2026-05-10" }]) {
      expect(await outcome(LOCAL, { preference: PREF, ...extra })).toMatch(/only applies to topic/);
    }
  });

  test("a value of the wrong form refuses the call before any selector is tried", async () => {
    for (const wrong of [
      { since: "last week" },
      { topic: TOPIC, at: "last week" },
      { ids: "pref-lattice" },
      { topic: 7 },
      { topic: TOPIC, show_expired: "yes" },
    ]) {
      expect(typeof (await outcome(LOCAL, { preference: PREF, ...wrong }))).toBe("string");
    }
    expect(await outcome(LOCAL, {})).toMatch(/preference, ids, topic, since/);
    expect(await outcome(LOCAL, { ids: [], topic: " " })).toMatch(/preference, ids, topic, since/);
  });

  test("an unknown argument beside several selectors is refused as before", async () => {
    const { response } = await mcpHarness(mkTemp).call("brain_query", {
      preference: PREF,
      topic: TOPIC,
      topics: TOPIC,
    });
    expect(response.error?.code).toBe(INVALID_PARAMS);
    expect(response.error?.data).toMatchObject({
      code: "unknown_argument",
      unknown_arguments: [{ name: "topics", suggestion: "topic" }],
    });
  });

  test("a topic whose rule belongs to another owner is passed over as an unknown one", async () => {
    const foreign = await ask(SCOPED, { topic: "owned", since: SINCE });
    const unknown = await ask(SCOPED, { topic: "never-written", since: SINCE });
    expect(foreign["mode"]).toBe("since");
    expect(foreign).toEqual(unknown);
    expect(await ask(SCOPED, { topic: "owned" })).toEqual({
      ...(await ask(SCOPED, { topic: "never-written" })),
      topic: "owned",
    });
    expect((await ask(LOCAL, { topic: "owned" }))["preference"]).toMatchObject({ id: PREF_OWNED });
  });

  test("a rule of another owner does not hide the readable one of its topic", async () => {
    const { preference } = await ask(SCOPED, { topic: "shared" });
    expect(preference).toMatchObject({ id: "pref-shared-b" });
  });

  test("a call with one selector and the others empty answers without a receipt", async () => {
    const empty = { preference: "", ids: [], topic: null };
    expect(await ask(LOCAL, { ...empty, since: SINCE })).toEqual(
      await ask(LOCAL, { since: SINCE }),
    );
  });

  test("one telemetry row names the applied selector and the found rows only", async () => {
    const rows = async (): Promise<Answer[]> => {
      const telemetry = findTool(buildToolTable("full"), "brain_recall_telemetry");
      const listed = await telemetry.handler(contextOf(LOCAL), { operation: "list" });
      return (listed as Answer)["records"] as Answer[];
    };
    expect(await rows()).toEqual([]);
    // A value of the wrong form is refused before a selector is read, so no row says one was.
    const malformed = { preference: PREF, topic: TOPIC, show_expired: "yes", telemetry: true };
    expect(await outcome(LOCAL, malformed)).toMatch(/show_expired/);
    expect(await rows()).toEqual([]);
    await ask(LOCAL, { ids: [PREF, SIG, SIG_ABSENT], topic: TOPIC, telemetry: true });
    const written = await rows();
    expect(written).toHaveLength(1);
    const payload = written[0]!["payload"] as Answer;
    expect(payload["metadata"]).toEqual({ query_kind: "ids" });
    expect(payload["result_count"]).toBe(2);
    expect(JSON.stringify(payload)).not.toContain(SIG);
    expect(JSON.stringify(payload)).not.toContain(TOPIC);
  });

  test("law: the first in order that finds something answers as if it stood alone", async () => {
    const values = {
      preference: [PREF, PREF_RESERVED, PREF_OWNED, PREF_ABSENT, RETIRED],
      ids: [[PREF_ABSENT, SIG], [SIG_RESERVED], [SIG_ABSENT, "x"], [PREF_OWNED]],
      topic: [TOPIC, "reserved", "nothing", "owned"],
      since: ["2026-05-01T00:00:00Z", "2099-01-01T00:00:00Z"],
    } as const;
    const ORDER = ["preference", "ids", "topic", "since"] as const;
    const finds = (answer: Answer | string): boolean => {
      if (typeof answer === "string") return false;
      switch (answer["mode"]) {
        case "preference":
          return true;
        case "ids":
          return rowsOf(answer).some((row) => row["found"] === true);
        case "topic":
          return (
            answer["preference"] !== null ||
            (answer["signals"] as unknown[]).length > 0 ||
            (answer["all_log_events"] as unknown[]).length > 0
          );
        default:
          return (answer["events"] as unknown[]).length > 0;
      }
    };
    const optional = <T>(of: ReadonlyArray<T>) =>
      fc.option(fc.constantFrom(...of), { nil: undefined });
    const applied = new Set<string>();
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...CALLERS),
        fc.record({
          preference: optional(values.preference),
          ids: optional<ReadonlyArray<string>>(values.ids),
          topic: optional(values.topic),
          since: optional(values.since),
        }),
        async (caller, args) => {
          const sent = ORDER.filter((name) => args[name] !== undefined);
          fc.pre(sent.length > 0);
          const alone = [];
          for (const name of sent) alone.push(await outcome(caller, { [name]: args[name] }));
          const first = alone.findIndex(finds);
          const at = Math.max(first, 0);
          applied.add(`${sent.length > 1} ${sent[at]} ${first >= 0}`);

          const answer = await outcome(caller, args);
          if (typeof alone[at] === "string" || sent.length === 1) {
            expect(answer).toEqual(alone[at]!);
            return;
          }
          expect(answer).toEqual({
            ...(alone[at] as Answer),
            selector: {
              applied: sent[at],
              ignored: sent.flatMap((name, i) =>
                i === at
                  ? []
                  : [{ name, reason: first >= 0 && i > at ? "lower_precedence" : "not_found" }],
              ),
            },
          });
        },
      ),
      { numRuns: 250, seed: SEED },
    );
    for (const name of ORDER) expect(applied).toContain(`true ${name} true`);
    expect(applied).toContain("true preference false");
    expect(applied).toContain("true ids false");
  });

  test("the picker tries no selector after the one it applies", async () => {
    const tried: string[] = [];
    const selector = (name: string, found: boolean) => ({
      name,
      read: () => {
        tried.push(name);
        return { found, name };
      },
    });
    const picked = await pickSelector([
      selector("a", false),
      selector("b", true),
      selector("c", true),
    ]);
    expect(tried).toEqual(["a", "b"]);
    expect(picked).toEqual({
      applied: "b",
      outcome: { found: true, name: "b" },
      ignored: [
        { name: "a", reason: "not_found" },
        { name: "c", reason: "lower_precedence" },
      ],
    });
  });
});

/**
 * The answers of calls with one selector, recorded before `ids` and the
 * receipt existed.
 */
const RECORDED: ReadonlyArray<readonly [Args, Answer | string]> = [
  [
    { preference: "pref-lattice" },
    {
      mode: "preference",
      preference: {
        kind: "brain-preference",
        id: "pref-lattice",
        created_at: "2026-05-01T00:00:00Z",
        confirmed_at: "2026-05-02T00:00:00Z",
        unconfirmed_until: "2026-05-08T00:00:00Z",
        topic: "lattice",
        status: "confirmed",
        principle: "Principle of lattice",
        evidenced_by: ["[[sig-2026-05-01-lattice]]"],
        applied_count: 0,
        violated_count: 0,
        last_evidence_at: null,
        confidence: "low",
        confidence_value: null,
        pinned: false,
        tags: ["brain", "brain/preference", "brain/topic/lattice"],
      },
      evidence: [
        {
          timestamp: "2026-05-04T00:00:00Z",
          event_type: "apply-evidence",
          body: { preference: "[[pref-lattice]]", result: "applied", origin_channel: "unset" },
        },
        {
          timestamp: "2026-05-04T00:03:00Z",
          event_type: "apply-evidence",
          body: { preference: "[[pref-lattice]]", result: "applied", origin_channel: "unset" },
        },
      ],
    },
  ],
  [
    { preference: "pref-never-written" },
    "brain query: no preference or retired entry found for id 'pref-never-written'",
  ],
  [
    { topic: "lattice", show_expired: true },
    {
      mode: "topic",
      topic: "lattice",
      signals: [
        {
          kind: "brain-signal",
          id: "sig-2026-05-01-one",
          created_at: "2026-05-01T00:00:00Z",
          topic: "lattice",
          signal: "positive",
          agent: "tester",
          principle: "Principle of one",
          tags: ["brain", "brain/signal", "brain/topic/lattice"],
        },
        {
          kind: "brain-signal",
          id: "sig-2026-05-01-processed",
          created_at: "2026-05-02T00:00:00Z",
          topic: "lattice",
          signal: "positive",
          agent: "tester",
          principle: "Principle of processed",
          tags: ["brain", "brain/signal", "brain/topic/lattice"],
        },
        {
          kind: "brain-signal",
          id: "sig-2026-05-01-lapsed",
          created_at: "2026-05-03T00:00:00Z",
          topic: "lattice",
          signal: "positive",
          agent: "tester",
          principle: "Principle of lapsed",
          tags: ["brain", "brain/signal", "brain/topic/lattice"],
          expiration_date: "2026-06-01",
        },
        {
          kind: "brain-signal",
          id: "sig-2026-05-01-reserved",
          created_at: "2026-05-04T00:00:00Z",
          topic: "lattice",
          signal: "positive",
          agent: "tester",
          principle: "Principle of reserved",
          tags: ["brain", "brain/signal", "brain/topic/lattice"],
        },
      ],
      preference: {
        kind: "brain-preference",
        id: "pref-lattice",
        created_at: "2026-05-01T00:00:00Z",
        confirmed_at: "2026-05-02T00:00:00Z",
        unconfirmed_until: "2026-05-08T00:00:00Z",
        topic: "lattice",
        status: "confirmed",
        principle: "Principle of lattice",
        evidenced_by: ["[[sig-2026-05-01-lattice]]"],
        applied_count: 0,
        violated_count: 0,
        last_evidence_at: null,
        confidence: "low",
        confidence_value: null,
        pinned: false,
        tags: ["brain", "brain/preference", "brain/topic/lattice"],
      },
      all_log_events: [
        {
          timestamp: "2026-05-04T00:00:00Z",
          event_type: "apply-evidence",
          body: { preference: "[[pref-lattice]]", result: "applied", origin_channel: "unset" },
        },
        {
          timestamp: "2026-05-04T00:03:00Z",
          event_type: "apply-evidence",
          body: { preference: "[[pref-lattice]]", result: "applied", origin_channel: "unset" },
        },
      ],
    },
  ],
  [
    { topic: "nothing" },
    { mode: "topic", topic: "nothing", signals: [], preference: null, all_log_events: [] },
  ],
  [
    { since: "2026-05-04T00:02:00Z" },
    {
      mode: "since",
      since: "2026-05-04T00:02:00.000Z",
      events: [
        {
          timestamp: "2026-05-04T00:02:00Z",
          event_type: "apply-evidence",
          body: { preference: "[[pref-former]]", result: "applied", origin_channel: "unset" },
        },
        {
          timestamp: "2026-05-04T00:03:00Z",
          event_type: "apply-evidence",
          body: { preference: "[[pref-lattice]]", result: "applied", origin_channel: "unset" },
        },
      ],
    },
  ],
];

test("one selector is answered byte for byte as before", async () => {
  // As text, so the order of the fields is held too.
  for (const [args, recorded] of RECORDED) {
    expect(JSON.stringify(await outcome(LOCAL, args))).toBe(JSON.stringify(recorded));
  }
});
