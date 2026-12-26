/**
 * What a reader on another machine is told of a withheld page by the open
 * pages and the log rows that name it: nothing, so a brain that holds the page
 * answers as one that never had it. The comparison is of whole answers, on
 * page files and in the store; at local reach the names are all there.
 */

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import {
  appendLogEvent,
  type BrainLogEntry,
  type BrainLogEntryPayload,
} from "../../src/core/brain/log.ts";
import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
import {
  BRAIN_LOG_EVENT_KIND,
  NOTE_WRITE_OP,
  REMOTE_DENY_VISIBILITY_TOKEN,
  TRANSPORT_REACH,
  type TransportReach,
} from "../../src/core/paths/index.ts";
import { logEntriesAtReach, textShown } from "../../src/core/brain/log-events-at-reach.ts";
import { readLogDay } from "../../src/core/brain/log-jsonl.ts";
import { openNotes } from "../../src/core/brain/notes/index.ts";
import { sha256Hex } from "../../src/core/integrity/index.ts";
import { DEFAULT_RELATION_TYPES } from "../../src/core/graph/relation-vocab.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { reachView } from "../../src/core/sources/reach-view.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { addQuarantine } from "../../src/core/store/shard-quarantine-write.ts";
import { lineSha256At } from "../../src/core/store/shard-quarantine.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { partitionRecords, switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { SNAPSHOT_GATE } from "../helpers/destructive-effects.ts";
import { expectLinear, LINEAR_TEST_TIMEOUT_MS } from "../helpers/linear-time.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { request } from "./remote-reader-fixture.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { appendApplyEvidence, writeSignal, writePreference, moveToRetired } =
  await openRules().groups("signals", "preferences", "evidence");
const { mergePreferences } = await openRules().lifecycle();
const { applyNoteRevert, planNoteRevert } = await openNotes().history();

const { local: LOCAL, remote: REMOTE } = TRANSPORT_REACH;
const MODES = ["files", "store"] as const;
type Mode = (typeof MODES)[number];

/** Every withheld page has this in its name, its topic and its text. */
const HIDDEN = "zzhidden";
const DAY = "2026-05-04";

/** The id of the page or the record at `path`. */
const idOf = (path: string): string => basename(path, ".md");

let env: StoreEnv | null = null;
const clean = (): void => {
  env?.cleanup();
  env = null;
};
afterEach(clean);

function brain(mode: Mode): StoreEnv {
  clean();
  env = makeStoreEnv("o2b-private-names-", {
    dualWrite: false,
    ...(mode === "files" ? { partitions: [] } : {}),
  });
  if (mode === "store") switchDevice(env.storeRoot);
  return env;
}

interface RecordFields {
  readonly topic?: string;
  readonly hidden?: boolean;
  readonly refs?: ReadonlyArray<string>;
  readonly expires?: string;
  readonly raw?: string;
  readonly made?: string;
  readonly principle?: string;
}

const visibility = (hidden: boolean | undefined) =>
  hidden === true ? { visibility: [REMOTE_DENY_VISIBILITY_TOKEN] } : {};

function rule(at: StoreEnv, slug: string, fields: RecordFields = {}): string {
  return writePreference(
    at.vault,
    {
      slug,
      topic: fields.topic ?? slug,
      principle: fields.principle ?? `Principle of ${slug}`,
      created_at: fields.made ?? "2026-05-01T00:00:00Z",
      unconfirmed_until: "2026-05-08T00:00:00Z",
      confirmed_at: "2026-05-02T00:00:00Z",
      status: "confirmed",
      evidenced_by: fields.refs ?? [],
      ...(fields.expires === undefined ? {} : { expiration_date: fields.expires }),
      ...visibility(fields.hidden),
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() },
  ).path;
}

function signal(at: StoreEnv, slug: string, fields: RecordFields = {}): string {
  return writeSignal(
    at.vault,
    {
      slug,
      topic: fields.topic ?? slug,
      signal: "negative",
      agent: "tester",
      principle: `Words of ${slug}`,
      created_at: "2026-05-01T00:00:00Z",
      date: "2026-05-01",
      ...(fields.refs === undefined ? {} : { source: fields.refs }),
      ...(fields.raw === undefined ? {} : { raw: fields.raw }),
      ...visibility(fields.hidden),
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  ).path;
}

function retire(at: StoreEnv, path: string, by: string): string {
  return moveToRetired(at.vault, path, "stale-no-evidence", {
    now: new Date("2026-05-03T00:00:00Z"),
    retired_by: by,
  }).path;
}

function log(
  at: StoreEnv,
  minute: number,
  eventType: BrainLogEntry["eventType"],
  body: BrainLogEntryPayload,
): void {
  const timestamp = `${DAY}T00:${String(minute).padStart(2, "0")}:00Z`;
  appendLogEvent(at.vault, { timestamp, eventType, body }, { deviceId: "" });
}

/** Rewrite a page of a brain on page files. */
const edit = (path: string, change: (text: string) => string): void =>
  writeFileSync(path, change(readFileSync(path, "utf8")));

const addField = (path: string, line: string): void =>
  edit(path, (text) => text.replace(/\n---\n/u, `\n${line}\n---\n`));

/** Withhold a page that was open while the others were written, as its mark arrives later. */
function reserve(at: StoreEnv, mode: Mode, path: string): void {
  if (mode === "files") {
    addField(path, `visibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]`);
    return;
  }
  const id = idOf(path).replace(/^ret-/u, "pref-");
  const record = partitionRecords(at.storeRoot, "shared").find(
    ({ kind, body }) =>
      (kind === "preference-set" && body["preference"] === id) ||
      (kind === "signal" && body["id"] === id),
  )!;
  appendRecord(openStore({ root: at.storeRoot, device: "dev-a" }), {
    partition: "private",
    stream: "events",
    kind: record.kind,
    agent: record.agent,
    body: record.body,
  });
}

async function answer(
  at: StoreEnv,
  reach: TransportReach,
  method: string,
  params: Record<string, unknown>,
): Promise<string> {
  const { result, error } = await request(at, reach, method, params);
  // The address of the vault is made anew for each brain.
  return JSON.stringify(result ?? error).replace(/vault:\/\/[0-9a-f]+/gu, "vault://ID");
}

const tool = (at: StoreEnv, reach: TransportReach, name: string, args: Record<string, unknown>) =>
  answer(at, reach, "tools/call", { name, arguments: args });

async function query(
  at: StoreEnv,
  reach: TransportReach,
  args: Record<string, unknown>,
): Promise<Record<string, any>> {
  const { result } = await request(at, reach, "tools/call", {
    name: "brain_query",
    arguments: args,
  });
  return (result as { structuredContent: Record<string, any> }).structuredContent;
}

/** The words of the notes in the log, as a reader gets them. */
const notesAt = async (at: StoreEnv, reach: TransportReach): Promise<string[]> =>
  (await query(at, reach, { since: "2026-05-01" }))["events"].map(
    (row: { readonly body: { readonly text: string } }) => row.body.text,
  );

const logNotes = (at: StoreEnv, texts: ReadonlyArray<string>): void =>
  texts.forEach((text, index) => log(at, index + 1, BRAIN_LOG_EVENT_KIND.note, { text }));

/** A page of the vault outside the memory folders. */
function pageAt(at: StoreEnv, rel: string, hidden: boolean): void {
  const path = join(at.vault, rel);
  mkdirSync(dirname(path), { recursive: true });
  const mark = hidden ? `visibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]\n` : "";
  writeFileSync(path, `---\ntitle: Page\n${mark}---\nWords\n`);
}

/** A note that says itself that it is withheld. */
const MARKED = `---\nvisibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]\n---\nWords\n`;

/** Write a note and log the write as the tools do. */
function writeNote(at: StoreEnv, minute: number, target: string, bytes: string): void {
  const path = join(at.vault, target);
  const before = existsSync(path) ? readFileSync(path, "utf8") : null;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  log(at, minute, BRAIN_LOG_EVENT_KIND.noteWrite, {
    write_id: `write-${minute}`,
    op: before === null ? NOTE_WRITE_OP.create : NOTE_WRITE_OP.update,
    target,
    hash_before: before === null ? "absent" : sha256Hex(before),
    hash_after: sha256Hex(bytes),
    bytes_before: String(before?.length ?? 0),
    bytes_after: String(bytes.length),
    agent: "tester",
  });
}

function moveNote(at: StoreEnv, from: string, to: string): void {
  mkdirSync(dirname(join(at.vault, to)), { recursive: true });
  renameSync(join(at.vault, from), join(at.vault, to));
}

function revertNote(at: StoreEnv, path: string): void {
  const { digest } = planNoteRevert(at.vault, { path });
  applyNoteRevert(at.vault, { path }, digest, SNAPSHOT_GATE, {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    now: new Date(`${DAY}T01:00:00Z`),
    agent: "tester",
    configPath: defaultConfigPath(),
  });
}

/** Everything that serves a record, its fields or a row of the log. */
const READS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["brain_query", { since: "2026-05-01" }],
  ["brain_query", { preference: "pref-open" }],
  ["brain_query", { preference: "ret-old" }],
  ["brain_query", { ids: ["pref-open", "ret-old", `pref-${HIDDEN}`, `ret-${HIDDEN}-old`] }],
  ["brain_query", { topic: "open" }],
  ["brain_query", { topic: HIDDEN }],
  ["brain_agent_query", {}],
  ["brain_agent_query", { query: HIDDEN }],
  ["brain_agent_diff", {}],
  ["brain_event_trace", { date: DAY }],
  ["brain_backlinks", { id: "pref-open" }],
];
const PAGES: ReadonlyArray<string> = [
  "o2b://preference/open",
  "o2b://preference/old",
  "o2b://rule-topic/open",
  `o2b://log/${DAY}`,
  "o2b://backlinks/pref-open",
];

async function everyAnswer(at: StoreEnv, reach: TransportReach): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [name, args] of READS) {
    out[`${name} ${JSON.stringify(args)}`] = await tool(at, reach, name, args);
  }
  for (const uri of PAGES) out[uri] = await answer(at, reach, "resources/read", { uri });
  return out;
}

const only = <T>(when: boolean, ...items: T[]): T[] => (when ? items : []);

/** One brain of open pages and rows; with `hidden` also withheld pages, named all over it. */
function namedAllOver(mode: Mode, hidden: boolean): StoreEnv {
  const at = brain(mode);
  const made = hidden
    ? [
        signal(at, HIDDEN, { topic: "open" }),
        rule(at, HIDDEN),
        retire(at, rule(at, `${HIDDEN}-old`, { topic: HIDDEN }), "[[Brain/log/2026-05-03]]"),
      ]
    : [];
  const open = idOf(
    signal(at, "open", hidden ? { refs: [`[[pref-${HIDDEN}]]`, `[[ret-${HIDDEN}-old]]`] } : {}),
  );
  const sources = [open, ...made.slice(0, 1).map(idOf)].map((id) => `[[${id}]]`);
  rule(at, "open", { refs: sources });
  retire(at, rule(at, "old"), "[[Brain/log/2026-05-03]]");

  const { applyEvidence, dream, note, reconcile } = BRAIN_LOG_EVENT_KIND;
  log(at, 1, applyEvidence, {
    preference: "[[pref-open]]",
    artifact: "[[notes/a]]",
    result: "applied",
    agent: "tester",
  });
  log(at, 2, note, { text: "An open milestone" });
  log(at, 3, dream, {
    run_id: "run-1",
    confirmed: ["[[pref-open]]", ...only(hidden, `[[pref-${HIDDEN}]]`)],
    ...(hidden
      ? {
          suppressed: [`[[${open}]] ← [[ret-${HIDDEN}-old|Principle of ${HIDDEN}]]`],
          topic_key_contentions: [`open: pref-open, pref-${HIDDEN}`],
          contradictions: [HIDDEN],
          archived_signals: made.slice(0, 1).map(idOf),
        }
      : {}),
  });
  if (hidden) {
    log(at, 4, applyEvidence, {
      preference: "[[pref-open]]",
      artifact: "[[notes/a]]",
      result: "applied",
      agent: "tester",
      note: `see [[pref-${HIDDEN}]] too`,
    });
    log(at, 5, note, { text: `milestone of pref-${HIDDEN}, done` });
    log(at, 6, note, { text: `moved Brain/retired/ret-${HIDDEN}-old.md away` });
    log(at, 7, reconcile, { topic: HIDDEN, preference: "[[pref-open]]" });
  }
  for (const path of made) reserve(at, mode, path);
  return at;
}

describe.each(MODES)("a brain in %s", (mode) => {
  test("answers a reader from afar as if a withheld page had never been", async () => {
    const withPage = await everyAnswer(namedAllOver(mode, true), REMOTE);
    const without = await everyAnswer(namedAllOver(mode, false), REMOTE);
    for (const [read, text] of Object.entries(without)) {
      // A link that leads nowhere is withheld in the same words.
      expect([read, withPage[read]]).toEqual([read, text]);
    }
  });

  test("names everything at local reach", async () => {
    const at = namedAllOver(mode, true);
    const { events } = await query(at, LOCAL, { since: "2026-05-01" });
    const rows = JSON.stringify(events);
    for (const named of [
      `Principle of ${HIDDEN}`,
      `open: pref-open, pref-${HIDDEN}`,
      `milestone of pref-${HIDDEN}, done`,
      `see [[pref-${HIDDEN}]] too`,
    ]) {
      expect(rows).toContain(named);
    }
    const { preference } = await query(at, LOCAL, { preference: "pref-open" });
    expect(preference.evidenced_by).toHaveLength(2);
    expect(preference.evidenced_by[1]).toContain(HIDDEN);
  });

  test("the diagnosis quotes no use of a rule beside a withheld note", async () => {
    const at = brain(mode);
    rule(at, "open");
    const note = join(at.vault, "notes", `${HIDDEN}.md`);
    mkdirSync(dirname(note), { recursive: true });
    writeFileSync(note, "---\ntitle: Note\n---\nWords\n");
    for (const name of [HIDDEN, "shown"]) {
      appendApplyEvidence(
        at.vault,
        {
          pref_id: "pref-open",
          artifact: `[[notes/${name}:9-1]]`,
          agent: "tester",
          result: "applied",
        },
        { platformDirsEnv: processDirsEnv() },
      );
    }
    reserve(at, "files", note);
    const local = await tool(at, LOCAL, "brain_doctor", {});
    expect(local).toContain(`notes/${HIDDEN}`);
    const remote = await tool(at, REMOTE, "brain_doctor", {});
    expect(remote).toContain("notes/shown");
    expect(remote).not.toContain(HIDDEN);
  });

  test("a rule retired by a withheld one tells that only at local reach", async () => {
    const at = brain(mode);
    const by = rule(at, HIDDEN);
    retire(at, rule(at, "old"), `[[${idOf(by)}]]`);
    reserve(at, mode, by);
    const retiredBy = async (reach: TransportReach) =>
      (await query(at, reach, { preference: "ret-old" }))["preference"].retired_by;
    expect(await retiredBy(LOCAL)).toBe(`[[pref-${HIDDEN}]]`);
    expect(await retiredBy(REMOTE)).toBe("(link withheld)");
  });

  test("a link to a day of the log reads the same whether the day has a page or not", async () => {
    const at = brain(mode);
    log(at, 1, BRAIN_LOG_EVENT_KIND.note, { text: "An open milestone" });
    const links = (day: string): string[] => [
      `[[Brain/log/${day}]]`,
      `[[Brain/log/${day}.md]]`,
      `[[Brain/log/${day}|that day]]`,
      `[[Brain/log/${day}#Notes]]`,
      `[that day](Brain/log/${day}.md)`,
      `[that day](Brain/log/${day}.md "A day")`,
      `Brain/log/${day}`,
      `Brain/log/${day}.md`,
    ];
    for (const [slug, day] of [
      ["one", DAY],
      ["two", "2026-05-03"],
    ] as const) {
      for (const [index, link] of links(day).entries()) {
        const name = `${slug}-${index}`;
        const principle = `Words of ${link}`;
        retire(at, rule(at, name, { refs: [link], principle }), link);
        const { preference } = await query(at, REMOTE, { preference: `ret-${name}` });
        expect(preference).toMatchObject({ retired_by: link, evidenced_by: [link] });
        expect(preference.principle).toContain(principle);
      }
    }
  });

  test("an id is judged whole, in any letters and inside emphasis", async () => {
    const at = brain(mode);
    for (const slug of ["café", "cafe-open", HIDDEN]) {
      retire(at, rule(at, slug, { hidden: slug !== "cafe-open" }), "[[Brain/log/2026-05-03]]");
    }
    const open = [
      "see _pref-cafe-open_ too",
      "about pref-cafe-open.",
      "see _Brain/retired/ret-cafe-open.md_ too",
    ];
    const withheld = [
      "[[pref-café|Words of it]]",
      "about pref-café, done",
      // The accent as a letter of its own.
      "about pref-café, done".normalize("NFD"),
      "[[pref-café]]".normalize("NFD"),
      `about _pref-${HIDDEN}_ today`,
      `about __pref-${HIDDEN}__.`,
      `see _Brain/retired/ret-${HIDDEN}.md_`,
      `see **Brain/preferences/pref-${HIDDEN}.md** too`,
      `see **Brain/retired/ret-${HIDDEN}.md:3**`,
      `see [it](Brain/retired/ret%2D${HIDDEN}.md)`,
    ];
    logNotes(at, [...withheld, ...open]);
    expect(await notesAt(at, REMOTE)).toEqual(open);
    expect(await notesAt(at, LOCAL)).toHaveLength(withheld.length + open.length);
  });

  test("a value that is a path outside the vault or to a page that is gone is withheld", async () => {
    const at = brain(mode);
    rule(at, "open");
    const open = [
      "100% done",
      "moved notes/lost.md away",
      // Inside a sentence it cannot be told from a path of the vault that is gone.
      "see /srv/elsewhere/plan.md today",
    ];
    logNotes(at, [
      "/srv/elsewhere/plan.md",
      "/srv/elsewhere/plan.md:3",
      "../elsewhere/plan.md",
      "[[../elsewhere/plan.md|the plan]]",
      "notes/lost.md",
      "notes/lost.md:3",
      "[[notes/lost.md|a page]] was edited",
      join(at.vault, "notes", "lost.md"),
      // An open rule has the name, but this was a page of another kind.
      "Brain/entities/pref-open.md",
      ...open,
    ]);
    expect(await notesAt(at, REMOTE)).toEqual(open);
  });

  test("an open page is named by each spelling of its path", async () => {
    const at = brain(mode);
    pageAt(at, "notes/caf\u00e9.md", false);
    pageAt(at, "notes/an open page.md", false);
    pageAt(at, `notes/${HIDDEN} caf\u00e9.md`, true);
    const open = [
      "notes/caf\u00e9.md",
      "[[notes/caf\u00e9.md]]",
      "notes/caf\u00e9.md:3",
      "[[notes/caf\u00e9|the page]]",
      "notes/an open page.md",
    ];
    const hidden = `notes/${HIDDEN} caf\u00e9.md`;
    logNotes(at, [
      hidden,
      hidden.normalize("NFD"),
      hidden.replaceAll(" ", "%20"),
      `[[${hidden}]]`,
      "notes/lost%2Emd",
      "notes/lost.md%23part",
      ...open,
    ]);
    expect(await notesAt(at, REMOTE)).toEqual(open);
  });

  test("the old path of a rule is judged by the rule that was there then", async () => {
    const at = brain(mode);
    const pathOf = (slug: string): string => `Brain/preferences/pref-${slug}.md`;
    retire(at, rule(at, "old"), "x");
    retire(at, rule(at, HIDDEN, { hidden: true }), "x");
    const rows = ["old", HIDDEN, "never"].map(pathOf);
    rows.forEach((text, index) =>
      appendLogEvent(
        at.vault,
        {
          timestamp: `2026-05-02T00:0${index}:00Z`,
          eventType: BRAIN_LOG_EVENT_KIND.note,
          body: { text },
        },
        { deviceId: "" },
      ),
    );
    // Logged when no rule that is left had the id: a later one had it, and is gone.
    logNotes(at, [
      pathOf("old"),
      "Brain/retired/ret-lost.md",
      "Brain/inbox/sig-2026-05-01-lost.md",
    ]);
    // A rule made after the row and retired since does not answer for it either.
    retire(at, rule(at, "never", { made: "2026-05-02T12:00:00Z" }), "x");
    expect(await notesAt(at, REMOTE)).toEqual([pathOf("old")]);
  });

  const LEAVES: Readonly<Record<string, (at: StoreEnv, rel: string) => void>> = {
    moved: (at, rel) => moveNote(at, rel, `elsewhere/${basename(rel)}`),
    archived: (at, rel) => moveNote(at, rel, `archive/${basename(rel)}`),
    renamed: (at, rel) => moveNote(at, rel, `notes/new-${basename(rel)}`),
    deleted: (at, rel) => rmSync(join(at.vault, rel)),
    "removed by a revert": revertNote,
  };

  test.each(
    Object.keys(LEAVES).flatMap((left) =>
      [true, false].map((isMarkedFirst) => [left, isMarkedFirst] as const),
    ),
  )(
    "the writes of a withheld note that was %s stay withheld (marked from the first: %p)",
    async (left, isMarkedFirst) => {
      const at = brain(mode);
      const [hidden, open] = [`notes/${HIDDEN}.md`, "notes/open.md"];
      writeNote(at, 1, open, "Words\n");
      writeNote(at, 2, hidden, isMarkedFirst ? MARKED : "Words\n");
      if (!isMarkedFirst) writeNote(at, 3, hidden, MARKED);
      const answers = async (reach: TransportReach) => ({
        query: (await query(at, reach, { since: "2026-05-01" }))["events"].map(
          (row: { readonly body: { readonly target: string } }) => row.body.target,
        ),
        writes: JSON.parse(await tool(at, reach, "brain_writes", {})).structuredContent.writes.map(
          (write: { readonly target: string }) => write.target,
        ),
        day: await answer(at, reach, "resources/read", { uri: `o2b://log/${DAY}` }),
      });
      const isShown = async (): Promise<void> => {
        const { query: rows, writes, day } = await answers(REMOTE);
        expect({ rows, writes }).toEqual({ rows: [open], writes: [open] });
        expect(day).toContain(open);
        expect(day).not.toContain(HIDDEN);
      };
      await isShown();
      LEAVES[left]!(at, hidden);
      expect(existsSync(join(at.vault, hidden))).toBe(false);
      await isShown();
      for (const [asked, text] of Object.entries(await everyAnswer(at, REMOTE))) {
        if (!asked.includes(HIDDEN)) expect([asked, text.includes(HIDDEN)]).toEqual([asked, false]);
      }
      const here = await answers(LOCAL);
      expect(here.query).toContain(hidden);
      expect(here.writes).toContain(hidden);
      expect(here.day).toContain(hidden);
    },
  );

  test("a signal named by the place it was moved from is judged by its record", async () => {
    const at = brain(mode);
    const moved = [HIDDEN, "open"].map((slug) => {
      const path = signal(at, slug, { hidden: slug === HIDDEN });
      if (mode === "files") {
        const processed = join(dirname(path), "processed");
        mkdirSync(processed, { recursive: true });
        renameSync(path, join(processed, basename(path)));
      } else {
        appendRecord(openStore({ root: at.storeRoot, device: "dev-a" }), {
          partition: slug === HIDDEN ? "private" : "shared",
          stream: "events",
          kind: "signal-state",
          agent: "tester",
          body: { signal: idOf(path), state: "consumed" },
        });
      }
      return `Brain/inbox/${idOf(path)}.md`;
    });
    const asked = moved.map((path) => `see ${path} for it`);
    logNotes(at, [...moved, ...asked]);
    // On page files the id can be used again, so the old path alone tells nobody whose it was.
    expect(await notesAt(at, REMOTE)).toEqual([...only(mode === "store", moved[1]!), asked[1]!]);
  });

  test("shows every row about open pages from afar, byte for byte", async () => {
    const at = brain(mode);
    const id = idOf(signal(at, "open"));
    rule(at, "open", { refs: [`[[${id}]]`] });
    rule(at, "second", { topic: "Open" });
    retire(at, rule(at, "old"), "[[pref-open]]");
    log(at, 1, BRAIN_LOG_EVENT_KIND.note, {
      text: "see [[pref-open|the rule]], pref-second and ret-old; pref-ixes, src/pref-open.ts, a/b.",
    });
    log(at, 2, BRAIN_LOG_EVENT_KIND.dream, {
      run_id: "run-1",
      confirmed: ["[[pref-open]]"],
      suppressed: [`[[${id}]] ← [[ret-old|Principle of old]]`],
      topic_key_contentions: ["open: pref-open, pref-second"],
      contradictions: ["open"],
    });
    const since = { since: "2026-05-01" };
    expect((await query(at, REMOTE, since)).events).toEqual((await query(at, LOCAL, since)).events);
    expect((await query(at, REMOTE, since)).events).toHaveLength(2);
    const old = await query(at, REMOTE, { preference: "ret-old" });
    expect(old["preference"].retired_by).toBe("[[pref-open]]");
  });

  test("tells from afar the counts and the time of the uses it shows", async () => {
    const figures = async (hidden: boolean, reach: TransportReach) => {
      const at = brain(mode);
      rule(at, "open");
      const note = join(at.vault, "notes", `${HIDDEN}.md`);
      mkdirSync(dirname(note), { recursive: true });
      writeFileSync(note, "---\ntitle: Note\n---\nWords\n");
      const use = (hours: number, result: "applied" | "violated", words?: string): void => {
        appendApplyEvidence(
          at.vault,
          {
            pref_id: "pref-open",
            artifact: `[[notes/a-${hours}]]`,
            agent: "tester",
            result,
            ...(words === undefined ? {} : { note: words }),
          },
          { platformDirsEnv: processDirsEnv(), now: new Date(Date.now() - hours * 3_600_000) },
        );
      };
      use(50, "applied");
      use(40, "applied");
      if (hidden) {
        use(30, "applied", `see [[notes/${HIDDEN}]]`);
        use(20, "violated", `see [[notes/${HIDDEN}]]`);
      }
      await tool(at, LOCAL, "brain_dream", {});
      reserve(at, "files", note);
      const { preference } = await query(at, reach, { preference: "pref-open" });
      const byTopic = (await query(at, reach, { topic: "open" }))["preference"];
      expect(byTopic).toEqual(preference);
      const active = await answer(at, reach, "resources/read", { uri: "o2b://preferences/active" });
      expect(active).toContain(`applied_in_window: ${reach === LOCAL ? 3 : 2}`);
      expect(active).toContain(`(${preference.confidence_value.toFixed(2)})`);
      const uses = reach === LOCAL ? "applied: 3, violated: 1" : "applied: 2, violated: 0";
      const digest = await answer(at, reach, "resources/read", { uri: "o2b://digest/latest" });
      expect(digest).toContain(uses);
      const brief = await tool(at, reach, "brain_brief", { view: "digest", format: "json" });
      expect(brief).toContain(`\\"applied_count\\": ${reach === LOCAL ? 3 : 2}`);
      const head = await tool(at, reach, "brain_context", {});
      expect(head).toContain(`(${preference.confidence_value.toFixed(2)})`);
      return preference;
    };
    const shown = await figures(true, REMOTE);
    const never = await figures(false, REMOTE);
    expect([shown.applied_count, shown.violated_count]).toEqual([2, 0]);
    expect(shown.confidence).toBe(never.confidence);
    expect(shown.confidence_value).toBeCloseTo(never.confidence_value, 2);
    expect(Date.parse(shown.last_evidence_at)).toBeLessThan(Date.now() - 39 * 3_600_000);
    const local = await figures(true, LOCAL);
    expect([local.applied_count, local.violated_count]).toEqual([3, 1]);
  });

  test("a lapsed rule does not hide the live one of its topic", async () => {
    const at = brain(mode);
    rule(at, "a-lapsed", { topic: "shared", expires: "2026-06-01" });
    rule(at, "b-live", { topic: "shared" });
    for (const reach of [LOCAL, REMOTE]) {
      expect((await query(at, reach, { topic: "shared" }))["preference"].id).toBe("pref-b-live");
    }
  });
});

describe("in the store", () => {
  test("a signal is found by the name of its page and by its id", async () => {
    const at = brain("store");
    const names = [HIDDEN, "open"].map((slug) => {
      const hidden = slug === HIDDEN;
      const partition = hidden ? "private" : "shared";
      const id = idOf(signal(at, slug, { hidden }));
      const record = partitionRecords(at.storeRoot, partition).find(
        ({ kind, body }) => kind === "signal" && body["id"] === id,
      )!;
      // An imported signal keeps the name of the file it came from.
      const page = `sig-2026-04-01-${slug}-named`;
      const own = `sig-2026-04-01-${slug}-own`;
      appendRecord(openStore({ root: at.storeRoot, device: "dev-a" }), {
        partition,
        stream: "events",
        kind: "signal",
        agent: "tester",
        body: { ...record.body, id: own, path: `Brain/inbox/${page}.md` },
      });
      return { page, own };
    });
    const texts = names.flatMap(({ page, own }) => [
      `about ${page} today`,
      `about ${own} today`,
      `see Brain/inbox/${page}.md for it`,
    ]);
    logNotes(at, texts);
    expect(await notesAt(at, LOCAL)).toEqual(texts);
    expect(await notesAt(at, REMOTE)).toEqual(texts.slice(3));
  });

  test("of two records of one name the withheld one decides", async () => {
    const at = brain("store");
    const add = (id: string, page: string, hidden: boolean): void => {
      const partition = hidden ? "private" : "shared";
      const { body } = partitionRecords(at.storeRoot, "shared").find(
        ({ kind }) => kind === "signal",
      )!;
      appendRecord(openStore({ root: at.storeRoot, device: "dev-a" }), {
        partition,
        stream: "events",
        kind: "signal",
        agent: "tester",
        body: { ...body, id, path: `Brain/inbox/${page}.md` },
      });
    };
    signal(at, "seed");
    // The name of one page is the id of another record, in both orders.
    add("sig-2026-04-01-a", "sig-2026-04-01-b", false);
    add("sig-2026-04-01-b", "sig-2026-04-01-b-page", true);
    add("sig-2026-04-02-a", "sig-2026-04-02-b", true);
    add("sig-2026-04-02-b", "sig-2026-04-02-b-page", false);
    // Two pages of one name.
    add("sig-2026-04-03-a", "sig-2026-04-03-c", true);
    add("sig-2026-04-03-b", "sig-2026-04-03-c", false);
    add("sig-2026-04-04-a", "sig-2026-04-04-c", false);
    add("sig-2026-04-04-b", "sig-2026-04-04-c", true);
    const asked = ["01-b", "02-b", "03-c", "04-c"].map((name) => `about sig-2026-04-${name} today`);
    logNotes(at, [...asked, "about sig-2026-04-02-b-page today"]);
    expect(await notesAt(at, REMOTE)).toEqual(["about sig-2026-04-02-b-page today"]);
  });

  test("a private record that waits for its body may be the one a row is about", async () => {
    const at = brain("store");
    rule(at, "open");
    logNotes(at, ["about pref-open", "about pref-byname"]);
    expect(await notesAt(at, REMOTE)).toHaveLength(2);
    // A body too large for its line is a file of its own, which arrives later.
    appendRecord(openStore({ root: at.storeRoot, device: "dev-a" }), {
      partition: "private",
      stream: "events",
      kind: "signal",
      agent: "tester",
      body: { id: `sig-2026-05-01-${HIDDEN}`, raw: "words ".repeat(20_000) },
    });
    const root = join(at.storeRoot, "private");
    renameSync(join(root, "blobs"), join(at.parent, "blobs-away"));
    // The gap makes every record private until the line is set aside.
    expect(await notesAt(at, REMOTE)).toEqual([]);
    const events = join(root, "events", "dev-a");
    const [shard] = readdirSync(events);
    addQuarantine(at.storeRoot, {
      partition: "private",
      shard: `events/dev-a/${shard}`,
      offset: 0,
      sha256: lineSha256At(join(events, shard!), 0, root)!,
      kind: "blob-pending",
      reason: "test",
    });
    expect(await notesAt(at, REMOTE)).toEqual(["about pref-open"]);
    // It may be about any topic, whether the machine has a vault or not.
    const dream = {
      timestamp: `${DAY}T00:09:00Z`,
      eventType: BRAIN_LOG_EVENT_KIND.dream,
      body: { run_id: "run-1", contradictions: ["somewhere"] },
    } satisfies BrainLogEntry;
    for (const vault of [at.vault, null]) {
      expect(logEntriesAtReach(reachView(vault, REMOTE), [dream])).toEqual([]);
    }
  });

  test("a machine without a vault tells a topic no page is about", () => {
    const at = brain("store");
    rule(at, "open");
    const dream = {
      timestamp: `${DAY}T00:09:00Z`,
      eventType: BRAIN_LOG_EVENT_KIND.dream,
      body: { run_id: "run-1", contradictions: ["somewhere"] },
    } satisfies BrainLogEntry;
    expect(logEntriesAtReach(reachView(null, REMOTE), [dream])).toEqual([dream]);
  });
});

/** What `notes/zzhidden.md` holds, so a use whose note names it is a withheld one. */
const HIDDEN_NOTE = `notes/${HIDDEN}.md`;
const HOUR_MS = 3_600_000;
const DAY_HOURS = 24;
/** One clock for every time a test writes and then expects. */
const STARTED_MS = Date.now();
const ago = (hours: number): string =>
  `${new Date(STARTED_MS - hours * HOUR_MS).toISOString().slice(0, 19)}Z`;

type Use = readonly [hours: number, result: "applied" | "violated", hidden?: "hidden"];

/** The uses of a rule, some beside a page that is withheld later. */
function useRule(at: StoreEnv, slug: string, uses: ReadonlyArray<Use>): void {
  pageAt(at, HIDDEN_NOTE, false);
  for (const [hours, result, hidden] of uses) {
    appendApplyEvidence(
      at.vault,
      {
        pref_id: `pref-${slug}`,
        artifact: `[[notes/a-${hours}]]`,
        agent: "tester",
        result,
        ...(hidden === undefined ? {} : { note: `see [[notes/${HIDDEN}]]` }),
      },
      { platformDirsEnv: processDirsEnv(), now: new Date(ago(hours)) },
    );
  }
}

/** A rule made some hours ago with what `fields` says of it. */
function ruleSince(
  at: StoreEnv,
  slug: string,
  hours: number,
  fields: Partial<Parameters<typeof writePreference>[1]>,
): void {
  writePreference(
    at.vault,
    {
      slug,
      topic: slug,
      principle: `Principle of ${slug}`,
      created_at: ago(hours),
      unconfirmed_until: ago(hours - 14 * DAY_HOURS),
      confirmed_at: null,
      status: "unconfirmed",
      evidenced_by: [],
      ...fields,
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), configPath: defaultConfigPath() },
  );
}

const ruleOf = async (at: StoreEnv, reach: TransportReach, id: string) =>
  (await query(at, reach, { preference: id }))["preference"];

/** Every answer that is worked out from how the rules were used. */
const MADE_FROM_RULES: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["brain_pre_compress_pack", {}],
  ["brain_brief", { view: "morning" }],
  ["brain_brief", { view: "operator" }],
  ["brain_stale_scan", {}],
  ["brain_review_candidates", {}],
  ["brain_dream", { dry_run: true }],
  ["brain_retention", {}],
  ["brain_hygiene", {}],
];

describe.each(MODES)("a rule with withheld uses, in %s", (mode) => {
  test("the page tells the standing its open uses gave it", async () => {
    const at = brain(mode);
    const uses: ReadonlyArray<Use> = [
      [50, "applied", "hidden"],
      ...[40, 39, 38].map((hours): Use => [hours, "applied"]),
      ...[30, 29, 28, 27].map((hours): Use => [hours, "violated", "hidden"]),
    ];
    ruleSince(at, "open", 60, {});
    useRule(at, "open", uses);
    ruleSince(at, "forced", 60, {});
    useRule(at, "forced", [[50, "applied", "hidden"]]);
    await tool(at, LOCAL, "brain_dream", {});
    pageAt(at, HIDDEN_NOTE, true);
    const page = async (reach: TransportReach, slug = "open") => {
      const text = await answer(at, reach, "resources/read", { uri: `o2b://preference/${slug}` });
      const of = (key: string) => new RegExp(`${key}: \\\\?"?([^"\\\\]+)`, "u").exec(text)?.[1];
      return [of("_status"), of("_confirmed_at"), of("freshness_trend") !== undefined];
    };
    const time = (rows: ReadonlyArray<Use>) => ago(rows[0]![0]).slice(0, 16);
    const [status, confirmed, hasTrend] = await page(LOCAL);
    expect([status, hasTrend]).toEqual(["quarantine", true]);
    expect(confirmed).toStartWith(time(uses).slice(0, 13));
    const [statusAfar, confirmedAfar, hasTrendAfar] = await page(REMOTE);
    expect([statusAfar, hasTrendAfar]).toEqual(["confirmed", false]);
    expect(confirmedAfar).toStartWith(time(uses.slice(1)).slice(0, 13));
    const queried = await ruleOf(at, REMOTE, "pref-open");
    expect([queried.status, queried.confirmed_at]).toEqual([statusAfar, confirmedAfar]);
    // Nothing open confirmed it, so it reads as one confirmed when it was made.
    const created = (await ruleOf(at, REMOTE, "pref-forced")).created_at;
    expect(await page(REMOTE, "forced")).toEqual(["confirmed", created, false]);
    const digest = await answer(at, REMOTE, "resources/read", { uri: "o2b://preferences/active" });
    expect(digest).toContain("## Confirmed (2)");
  });

  test("the uses of a rule merged into it are judged like its own", async () => {
    const at = brain(mode);
    for (const slug of ["keep", "drop", "first"]) rule(at, slug, { topic: "one" });
    useRule(at, "first", [[60, "applied"]]);
    useRule(at, "drop", [
      [50, "applied"],
      [45, "violated", "hidden"],
    ]);
    useRule(at, "keep", [[20, "applied", "hidden"]]);
    await tool(at, LOCAL, "brain_dream", {});
    for (const [keep, drop] of [
      ["drop", "first"],
      ["keep", "drop"],
    ]) {
      mergePreferences(at.vault, `pref-${keep}`, `pref-${drop}`, {
        policy: testRulePolicy,
        configPath: at.configPath,
        platformDirsEnv: processDirsEnv(),
        agentName: "tester",
      });
    }
    pageAt(at, HIDDEN_NOTE, true);
    const local = await ruleOf(at, LOCAL, "pref-keep");
    expect([local.applied_count, local.violated_count]).toEqual([3, 1]);
    const { applied_count, violated_count, last_evidence_at } = await ruleOf(
      at,
      REMOTE,
      "pref-keep",
    );
    expect([applied_count, violated_count]).toEqual([2, 0]);
    expect(last_evidence_at.slice(0, 13)).toBe(ago(50).slice(0, 13));
    const digest = await answer(at, REMOTE, "resources/read", { uri: "o2b://digest/latest" });
    expect(digest).toContain("applied: 2, violated: 0");
    // The row of a merge counts every use of both rules.
    const figures = ["applied_sum", "signal_union", "violated_sum"];
    const merges = async (reach: TransportReach) =>
      (await query(at, reach, { since: "2026-05-01" }))["events"]
        .filter((row: { event_type: string }) => row.event_type === "merge")
        .map(({ body }: { body: object }) => figures.filter((name) => name in body));
    expect(await merges(REMOTE)).toEqual([[], []]);
    expect(await merges(LOCAL)).toEqual([figures, figures]);
  });

  test("a pass after a page became private leaves the rule open that was used beside it", async () => {
    const at = brain(mode);
    rule(at, "open");
    useRule(at, "open", [
      [50, "applied", "hidden"],
      [49, "applied", "hidden"],
    ]);
    pageAt(at, HIDDEN_NOTE, true);
    const readElsewhere = (): string[] =>
      (mode === "store" ? partitionRecords(at.storeRoot, "shared") : [])
        .map((record) => JSON.stringify(record))
        .filter((record) => record.includes(HIDDEN));
    const before = readElsewhere();
    await tool(at, LOCAL, "brain_dream", {});
    // The pass repeats none of these uses where another machine reads.
    expect(readElsewhere()).toEqual(before);
    expect(await ruleOf(at, LOCAL, "pref-open")).toMatchObject({ applied_count: 2 });
    expect(await ruleOf(at, REMOTE, "pref-open")).toMatchObject({
      status: "confirmed",
      applied_count: 0,
      last_evidence_at: null,
    });
  });

  test("a slug merged twice hands over its uses as the counts have them", async () => {
    // The state after the second merge, and after the pass that follows it.
    const figures = async (isWithheld: boolean, reach: TransportReach) => {
      const at = brain(mode);
      const unseen = (...uses: Use[]): Use[] => only(isWithheld, ...uses);
      const pass = (hours: number) => tool(at, LOCAL, "brain_dream", { now: ago(hours) });
      const merge = (keep: string, hours: number): void => {
        mergePreferences(at.vault, `pref-${keep}`, "pref-drop", {
          policy: testRulePolicy,
          configPath: at.configPath,
          platformDirsEnv: processDirsEnv(),
          agentName: "tester",
          now: new Date(ago(hours)),
        });
      };
      const counts = async () => {
        const out: Record<string, unknown> = {};
        pageAt(at, HIDDEN_NOTE, true);
        for (const slug of ["keep", "other"]) {
          const { applied_count, violated_count } = await ruleOf(at, reach, `pref-${slug}`);
          out[slug] = [applied_count, violated_count];
        }
        pageAt(at, HIDDEN_NOTE, false);
        return out;
      };
      const live = { topic: "one", status: "confirmed" } as const;
      for (const slug of ["keep", "other", "drop"]) {
        ruleSince(at, slug, 100, { ...live, confirmed_at: ago(99) });
      }
      useRule(at, "drop", [[90, "applied"], ...unseen([89, "violated", "hidden"])]);
      useRule(at, "keep", [[80, "applied"]]);
      await pass(75);
      merge("keep", 70);
      if (mode === "files") {
        // The page of the first rule makes room for that of the second.
        const retired = join(at.vault, "Brain", "retired");
        renameSync(join(retired, "ret-drop.md"), join(retired, "ret-drop-2.md"));
      }
      ruleSince(at, "drop", 60, { ...live, confirmed_at: ago(59) });
      useRule(at, "drop", [[50, "applied"], ...unseen([49, "applied", "hidden"])]);
      useRule(at, "keep", [[40, "applied"]]);
      useRule(at, "other", [[39, "applied"]]);
      const merged = await counts();
      await pass(35);
      merge("other", 30);
      const again = await counts();
      await pass(20);
      return [merged, again, await counts()];
    };
    const own = await figures(true, LOCAL);
    const shown = await figures(true, REMOTE);
    const without = await figures(false, REMOTE);
    expect(shown).toEqual(without);
    expect(own).not.toEqual(without);
  });

  test("what is made from the rules is the same with the withheld uses and without", async () => {
    const answers = async (isWithheld: boolean, reach: TransportReach) => {
      const at = brain(mode);
      const [longAgo, later] = [250, 200].map((days) => days * DAY_HOURS) as [number, number];
      const unseen = (...uses: Use[]): Use[] => only(isWithheld, ...uses);
      ruleSince(at, "doubted", 60, { principle: `Beside [[notes/${HIDDEN}]]` });
      useRule(at, "doubted", [
        ...[40, 39, 38].map((hours): Use => [hours, "applied"]),
        ...unseen(...[30, 29, 28, 27].map((hours): Use => [hours, "violated", "hidden"])),
      ]);
      ruleSince(at, "gone", 60, { status: "confirmed", confirmed_at: ago(59) });
      useRule(at, "gone", unseen([50, "applied", "hidden"], [49, "applied", "hidden"]));
      ruleSince(at, "trial", 60, {});
      await tool(at, LOCAL, "brain_dream", {});
      moveToRetired(
        at.vault,
        join(at.vault, "Brain", "preferences", "pref-gone.md"),
        "stale-no-evidence",
        { now: new Date(ago(2)), retired_by: "[[Brain/log/x]]" },
      );
      // A pass would write a row of today about rules this old.
      for (const [slug, open] of [
        ["stale", 1],
        ["idle", 0],
      ] as const) {
        const seen = isWithheld ? later - 1 : longAgo;
        ruleSince(at, slug, 260 * DAY_HOURS, {
          status: "confirmed",
          confirmed_at: ago(255 * DAY_HOURS),
          applied_count: open + (isWithheld ? 1 : 0),
          violated_count: isWithheld ? 1 : 0,
          last_evidence_at: open === 0 && !isWithheld ? null : ago(seen),
        });
        useRule(at, slug, [
          ...only<Use>(open === 1, [longAgo, "applied"]),
          ...unseen([later, "applied", "hidden"], [later - 1, "violated", "hidden"]),
        ]);
      }
      // No pass has seen these uses yet.
      useRule(at, "trial", unseen([20, "applied", "hidden"], [19, "applied", "hidden"]));
      pageAt(at, HIDDEN_NOTE, true);
      const out: Record<string, string> = {};
      for (const [name, args] of MADE_FROM_RULES) {
        // A time of the last hour is the moment of a pass or of the answer.
        out[`${name} ${JSON.stringify(args)}`] = (await tool(at, reach, name, args))
          .replace(/dream-[-\d]+/gu, "RUN")
          .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z/gu, (time) =>
            time > ago(1) ? "NOW" : time,
          );
      }
      return out;
    };
    const without = await answers(false, REMOTE);
    const withheld = await answers(true, REMOTE);
    const own = await answers(true, LOCAL);
    for (const [read, text] of Object.entries(without)) {
      expect([read, withheld[read]]).toEqual([read, text]);
      expect(withheld[read]).not.toContain(HIDDEN);
      // The owner's answer counts them, or there would be nothing to leave out.
      expect([read, own[read]]).not.toEqual([read, text]);
    }
  });

  test("a preview tells no change that only the withheld uses make", async () => {
    const previews = async (isWithheld: boolean, reach: TransportReach): Promise<unknown> => {
      const at = brain(mode);
      ruleSince(at, "open", 60, { status: "confirmed", confirmed_at: ago(59) });
      useRule(at, "open", [
        [50, "applied"],
        ...only<Use>(isWithheld, [40, "applied", "hidden"], [39, "violated", "hidden"]),
      ]);
      const now = ago(1);
      await tool(at, LOCAL, "brain_dream", { now });
      pageAt(at, HIDDEN_NOTE, true);
      const { structuredContent } = JSON.parse(
        await tool(at, reach, "brain_dream", { dry_run: true, now }),
      );
      return structuredContent.changed;
    };
    expect(await previews(false, LOCAL)).toBe(false);
    expect(await previews(false, REMOTE)).toBe(false);
    expect(await previews(true, REMOTE)).toBe(false);
  });

  test("the diagnosis quotes its open uses alone", async () => {
    const at = brain(mode);
    const [shown, hidden] = [250, 200].map((days) => days * DAY_HOURS) as [number, number];
    for (const slug of ["pinned", "loose"]) {
      ruleSince(at, slug, 260 * DAY_HOURS, {
        status: "confirmed",
        confirmed_at: ago(259 * DAY_HOURS),
        pinned: slug === "pinned",
        applied_count: 2,
        last_evidence_at: ago(hidden),
        confidence: "low",
        confidence_value: 0,
      });
      useRule(at, slug, [
        [shown, "applied"],
        [hidden, "applied", "hidden"],
      ]);
    }
    pageAt(at, HIDDEN_NOTE, true);
    const dayOfUse = (hours: number): string => ago(hours).slice(0, 10);
    for (const [reach, day, count] of [
      [LOCAL, dayOfUse(hidden), 2],
      [REMOTE, dayOfUse(shown), 1],
    ] as const) {
      const doctor = await tool(at, reach, "brain_doctor", {});
      expect(doctor).toContain(`[[pref-pinned]] is pinned but last_evidence_at=${day}`);
      expect(doctor).toContain(`[[pref-loose]] is confirmed but applied_count=${count}`);
      const health = JSON.parse(await tool(at, reach, "brain_health", {})).structuredContent;
      expect(health.stale_claims).toHaveLength(2);
      for (const claim of health.stale_claims) expect(claim.last_evidence_at).toStartWith(day);
    }
    // A trigger is written once, with the figures of the owner.
    await tool(at, LOCAL, "brain_trigger", { operation: "scan" });
    const triggers = (reach: TransportReach) =>
      tool(at, reach, "brain_trigger", { operation: "list" });
    expect(await triggers(LOCAL)).toContain(`(last: ${dayOfUse(hidden)}`);
    const afar = await triggers(REMOTE);
    expect(afar).toContain("pref-pinned has had no fresh evidence");
    expect(afar).not.toMatch(/last: |for \d+ days/u);
  });

  test("the rows of a pass tell no figure of it", async () => {
    const at = brain(mode);
    rule(at, "open", { principle: "Words (applied: 7, violated: 7)" });
    const link = "[[pref-open|Words (applied: 7, violated: 7)]]";
    log(at, 1, BRAIN_LOG_EVENT_KIND.dream, {
      run_id: "run-1",
      confidence_shifts: [`${link} high -> medium (applied: 9, violated: 4)`],
      reconciliations: [`${link} deadline ${DAY} <- applied ${DAY}T00:00:00Z, ${DAY}T00:01:00Z`],
    });
    const bodyAt = async (reach: TransportReach) =>
      (await query(at, reach, { since: "2026-05-01" }))["events"][0].body;
    expect(await bodyAt(REMOTE)).toMatchObject({
      // The bands count every use, so they would tell of a withheld one.
      confidence_shifts: [link],
      reconciliations: [`${link} deadline ${DAY}`],
    });
    expect((await bodyAt(LOCAL)).confidence_shifts[0]).toEndWith("(applied: 9, violated: 4)");
  });

  test("a digest names no withheld page in the words, the signals and the shifts of a rule", async () => {
    const at = brain(mode);
    const signals = ["seen", HIDDEN].map((slug) => signal(at, slug, { topic: "open" }));
    rule(at, HIDDEN);
    ruleSince(at, "open", 20, {
      principle: `Words beside [[${idOf(signals[1]!)}]]`,
      status: "confirmed",
      confirmed_at: ago(10),
      applied_count: 1,
      violated_count: 1,
      last_evidence_at: ago(9),
    });
    useRule(at, "open", [
      [10, "applied"],
      [9, "violated", "hidden"],
    ]);
    ruleSince(at, "fresh", 5, { evidenced_by: signals.map((path) => `[[${idOf(path)}]]`) });
    const old = rule(at, "gone", { principle: `Old words of [[pref-${HIDDEN}]]` });
    moveToRetired(at.vault, old, "stale-no-evidence", {
      now: new Date(ago(2)),
      retired_by: "[[Brain/log/x]]",
    });
    appendLogEvent(
      at.vault,
      {
        timestamp: ago(1),
        eventType: BRAIN_LOG_EVENT_KIND.dream,
        body: {
          run_id: "run-1",
          confidence_shifts: [
            "[[pref-open|Words]] high -> medium (applied: 1, violated: 1)",
            "[[pref-fresh|Words]] medium -> low (applied: 3, violated: 2)",
            `[[pref-${HIDDEN}|Words]] low -> low (applied: 3, violated: 2)`,
          ],
        },
      },
      { deviceId: "" },
    );
    reserve(at, mode, signals[1]!);
    reserve(at, mode, join(at.vault, "Brain", "preferences", `pref-${HIDDEN}.md`));
    pageAt(at, HIDDEN_NOTE, true);
    const digest = async (reach: TransportReach) => {
      const args = { view: "digest", format: "json" };
      const { content } = JSON.parse(await tool(at, reach, "brain_brief", args)).structuredContent;
      return { text: content as string, ...JSON.parse(content) };
    };
    const local = await digest(LOCAL);
    expect(local.text).toContain(`Old words of [[pref-${HIDDEN}]]`);
    expect(local.text).toContain('"signal_count": 2');
    expect(local.text).toContain('"from": "high"');
    const remote = await digest(REMOTE);
    expect(remote.text).not.toContain(HIDDEN);
    expect(remote.text).toContain("Words beside (link withheld)");
    expect(remote.text).toContain("Old words of (link withheld)");
    expect(remote.text).toContain('"signal_count": 1');
    // Every use of the other rule is open.
    expect(remote.confidence_shifts).toMatchObject([
      { id: "pref-fresh", from: "medium", to: "low", applied_count: null, violated_count: null },
    ]);
    expect(local.confidence_shifts).toHaveLength(3);
    const active = await answer(at, REMOTE, "resources/read", { uri: "o2b://preferences/active" });
    expect(active).toContain("Words beside (link withheld)");
  });
});

/** One rule after another under the slug `again`: each made, used and, but the last, retired. */
const LIVES: ReadonlyArray<readonly [string, ReadonlyArray<boolean>]> = [
  ["open, then withheld", [false, true]],
  ["withheld, then open", [true, false]],
  ["open, withheld, then open again", [false, true, false]],
];

const dayOf = (day: number): string => `2026-05-${String(day).padStart(2, "0")}T00:00:00Z`;

/** The rules `hidden` tells of, with the pages they ended as; the last is retired too when `all`. */
function usedAgain(
  at: StoreEnv,
  hidden: ReadonlyArray<boolean>,
  all: boolean,
  slug = "again",
): string[] {
  return hidden.map((isHidden, index) => {
    const word = isHidden ? HIDDEN : "shown";
    const start = 1 + index * 4;
    const made = dayOf(start);
    const principle = `The ${word} rule ${index}`;
    const page = rule(at, slug, { made, principle, hidden: isHidden });
    appendApplyEvidence(
      at.vault,
      {
        pref_id: `pref-${slug}`,
        artifact: `[[notes/${word}-${index}]]`,
        agent: "tester",
        result: "applied",
        note: `the ${word} use ${index}`,
      },
      { platformDirsEnv: processDirsEnv(), now: new Date(dayOf(start + 1)) },
    );
    const { dream } = BRAIN_LOG_EVENT_KIND;
    const body = { run_id: `run-${index}`, confirmed: [`[[pref-${slug}|${principle}]]`] };
    const timestamp = dayOf(start + 1).replace("T00:00", "T00:01");
    appendLogEvent(at.vault, { timestamp, eventType: dream, body }, { deviceId: "" });
    if (!all && index === hidden.length - 1) return page;
    const now = new Date(dayOf(start + 2));
    return moveToRetired(at.vault, page, "stale-no-evidence", {
      now,
      retired_by: "[[Brain/log/x]]",
      keepRetired: true,
    }).path;
  });
}

/** The rows of the log from afar, each by the rule it tells of. */
async function rowsAgain(at: StoreEnv, reach: TransportReach): Promise<string[]> {
  const { events } = await query(at, reach, { since: "2026-05-01" });
  return events.map((row: { event_type: string; body: Record<string, unknown> }) => {
    const [, word, index] = /(shown|zzhidden) rule (\d)/u.exec(JSON.stringify(row.body))!;
    return `${row.event_type} ${word} ${index}`;
  });
}

const READS_AGAIN: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["brain_query", { topic: "again" }],
  ["brain_query", { ids: ["pref-again", "ret-again", "ret-again-2", "ret-again-3"] }],
  ["brain_agent_query", {}],
  ...[2, 6, 10].map((day) => ["brain_event_trace", { date: dayOf(day).slice(0, 10) }] as const),
  ["brain_context", {}],
];

describe.each(LIVES)("a slug used again: %s", (_name, hidden) => {
  describe.each(["live", "retired"])("the last one %s", (end) => {
    const both = (index: number, word: string): string[] => [
      `apply-evidence ${word} ${index}`,
      `dream ${word} ${index}`,
    ];

    test("each row on page files is judged by the rule of its time", async () => {
      const at = brain("files");
      const pages = usedAgain(at, hidden, end === "retired");
      const names = ["ret-again", "ret-again-2", "ret-again-3"].slice(0, hidden.length);
      if (end === "live") names.splice(-1, 1, "pref-again");
      expect(pages.map(idOf)).toEqual(names);
      expect(await rowsAgain(at, REMOTE)).toEqual(
        hidden.flatMap((isHidden, index) => (isHidden ? [] : both(index, "shown"))),
      );
      expect(await rowsAgain(at, LOCAL)).toEqual(
        hidden.flatMap((isHidden, index) => both(index, isHidden ? HIDDEN : "shown")),
      );
      for (const [name, args] of READS_AGAIN) {
        expect(await tool(at, REMOTE, name, args)).not.toContain(HIDDEN);
      }
    });

    test("the store, where a slug is one rule, withholds it whole", async () => {
      const at = brain("store");
      usedAgain(at, hidden, end === "retired");
      expect(await rowsAgain(at, REMOTE)).toEqual([]);
      expect(await rowsAgain(at, LOCAL)).toHaveLength(hidden.length * 2);
      for (const [name, args] of READS_AGAIN) {
        expect(await tool(at, REMOTE, name, args)).not.toContain(HIDDEN);
      }
    });
  });
});

/** What only a page file can hold. */
describe("on page files", () => {
  test("a row that is the name of a withheld page is withheld, one like it is not", async () => {
    const at = brain("files");
    const page = join(at.vault, "Brain", "entities", `The ${HIDDEN} plan.md`);
    mkdirSync(dirname(page), { recursive: true });
    writeFileSync(page, `---\nvisibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]\n---\nWords\n`);
    log(at, 1, BRAIN_LOG_EVENT_KIND.note, { text: `The ${HIDDEN} plan` });
    log(at, 2, BRAIN_LOG_EVENT_KIND.note, { text: "The open plan" });
    const { events } = await query(at, REMOTE, { since: "2026-05-01" });
    expect(events.map((row: { body: { text: string } }) => row.body.text)).toEqual([
      "The open plan",
    ]);
  });

  test("the queries by agent keep a row the log keeps, by the rule of its time", async () => {
    const at = brain("files");
    usedAgain(at, [false, true], false);
    const rows = await tool(at, REMOTE, "brain_agent_query", { kind: "log" });
    expect(rows).toContain("the shown use 0");
    expect(rows).not.toContain(HIDDEN);
    const diff = await tool(at, REMOTE, "brain_agent_diff", { agents: ["tester", "other"] });
    expect(diff).toContain("the shown use 0");
    expect(diff).not.toContain(HIDDEN);
  });

  test("a link to the page of a rule is judged by the rule of its time", async () => {
    const at = brain("files");
    usedAgain(at, [true, false], true);
    const links = ["[it](pref-again.md)", "[[pref-again.md]]", "[[pref-again]]", "pref-again"];
    for (const [day, word] of [
      [2, HIDDEN],
      [6, "shown"],
    ] as const) {
      for (const link of links) {
        const timestamp = dayOf(day).replace("T00:00", "T00:02");
        const body = { text: `read ${link}, the ${word} one` };
        appendLogEvent(at.vault, { timestamp, eventType: BRAIN_LOG_EVENT_KIND.note, body });
      }
    }
    const { events } = await query(at, REMOTE, { since: "2026-05-01" });
    const notes = events.filter((row: { body: { text?: string } }) => row.body.text !== undefined);
    expect(notes.map((row: { body: { text: string } }) => row.body.text)).toEqual(
      links.map((link) => `read ${link}, the shown one`),
    );
  });

  for (const slug of ["again", "tea & milk"]) {
    const id = `pref-${slug}`;
    const links = [
      `[it](${id}.md)`,
      `[it](./${id}.md)`,
      `[it](${id}.md:12:5)`,
      `[it](<${id}.md>)`,
      `[[${id}]]`,
      `[[./${id}]]`,
      `[[${id}:12]]`,
      `[[${id}:L3-L9|a label]]`,
      `[[preferences/${id}]]`,
      `[[Brain/preferences/${id}]]`,
      `[[Brain/preferences/${id}.md]]`,
      `[it](../preferences/${id}.md)`,
      `[it](Brain/preferences/${encodeURIComponent(id)}.md)`,
    ];
    // Each rule of the slug has a private one after it or before it, live or retired.
    for (const [lives, all] of [
      [[false, true], true],
      [[false, true], false],
      [[true, false], false],
    ] as const) {
      const title = `${id}, ${lives.map((isHidden) => (isHidden ? "private" : "open")).join(" then ")}`;
      test(`every link is judged by the rule of its time: ${title}, ${all ? "retired" : "live"}`, async () => {
        const at = brain("files");
        usedAgain(at, lives, all, slug);
        const marks = lives.map((_, index) =>
          links.map((link, nth) => {
            const timestamp = dayOf(2 + index * 4).replace("T00:00", "T00:02");
            const mark = `mark-${index}-${nth}`;
            const { note, applyEvidence } = BRAIN_LOG_EVENT_KIND;
            const text = `read ${link} today, ${mark}s`;
            appendLogEvent(at.vault, { timestamp, eventType: note, body: { text } });
            const about = { preference: id, artifact: link, agent: `${mark}a` };
            appendLogEvent(at.vault, { timestamp, eventType: applyEvidence, body: about });
            return [`${mark}s`, `${mark}a`] as const;
          }),
        );
        const { events } = await query(at, REMOTE, { since: "2026-05-01" });
        const answer = JSON.stringify(events);
        const seen = marks.map((ofRule) =>
          ofRule.filter(([sentence]) => answer.includes(sentence)),
        );
        const used = marks.map((ofRule) =>
          ofRule.filter(([, artifact]) => answer.includes(artifact)),
        );
        for (const [index, isHidden] of lives.entries()) {
          if (isHidden) {
            expect([...seen[index]!, ...used[index]!]).toEqual([]);
            continue;
          }
          expect(seen[index]).toEqual(marks[index]!);
          expect(used[index]).toEqual(marks[index]!);
        }
      });
    }
  }

  test("a page elsewhere that shares the name of a retired rule is judged by itself", async () => {
    const at = brain("files");
    usedAgain(at, [false], true);
    log(at, 1, BRAIN_LOG_EVENT_KIND.note, { text: "read [[pref-again.md]] today" });
    const rows = async () => (await query(at, REMOTE, { since: DAY })).events.length;
    expect(await rows()).toBe(1);
    const copy = join(at.vault, "Brain", "archive", "ret-again.md");
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(copy, MARKED.replace("---\n", "---\naliases: [pref-again]\n"));
    expect(await rows()).toBe(0);
  });

  test("a path in a sentence is judged with the spaces of its name", async () => {
    const at = brain("files");
    pageAt(at, `Brain/entities/The ${HIDDEN} plan.md`, true);
    for (const name of [
      `Dr. ${HIDDEN}`,
      `Anna's ${HIDDEN}`,
      `${HIDDEN}, John`,
      `Plan (${HIDDEN})`,
    ]) {
      pageAt(at, `Brain/entities/${name}.md`, true);
    }
    pageAt(at, `Daily Notes/${HIDDEN}.md`, true);
    pageAt(at, `notes/pref-open ${HIDDEN}.md`, true);
    pageAt(at, "notes/The open plan.md", false);
    pageAt(at, "Brain/entities/An open plan.md", false);
    rule(at, "open");
    const open = [
      "moved notes/The open plan.md away",
      "moved Brain/entities/The lost plan.md away",
      "read notes/a and then wrote README.md too",
      "moved Brain/entities/An open plan away",
      "moved [it](Brain/entities/An%20open%20plan.md)",
    ];
    logNotes(at, [
      `moved Brain/entities/The ${HIDDEN} plan away`,
      `moved Brain/entities/The ${HIDDEN} plan, then the rest`,
      `moved [it](Brain/entities/The%20${HIDDEN}%20plan.md)`,
      `moved Brain/entities/The ${HIDDEN} plan.md away`,
      `moved "Brain/entities/The ${HIDDEN} plan.md:3" away`,
      `read Daily Notes/${HIDDEN}.md today`,
      `read notes/pref-open ${HIDDEN}.md today`,
      `see **Brain/entities/The ${HIDDEN} plan.md**`,
      `see **Brain/entities/The ${HIDDEN} plan**`,
      `(see "**Brain/entities/The ${HIDDEN} plan**").`,
      `moved Brain/entities/The ${HIDDEN} plan's owner`,
      `a "Brain/entities/The ${HIDDEN} plan"-based note`,
      `moved Brain/entities/Dr. ${HIDDEN} away`,
      `moved Brain/entities/Anna's ${HIDDEN} away`,
      `moved Brain/entities/${HIDDEN}, John away`,
      `moved (Brain/entities/Plan (${HIDDEN})).`,
      ...open,
    ]);
    expect(await notesAt(at, REMOTE)).toEqual(open);
  });

  test(
    "a text of any length is judged in a moment, and a name in it is found",
    async () => {
      const at = brain("files");
      pageAt(at, `Brain/entities/The ${HIDDEN}.md`, true);
      const refs = reachView(at.vault, REMOTE);
      const long = (part: string, size = 200_000): string => part.repeat(size / part.length);
      const texts: ReadonlyArray<(size: number) => string> = [
        ...["(", "!", "*", ".", "[["].map(
          (part) => (size: number) => `see Brain/entities/The ${long(part, size)}x`,
        ),
        ...["!", "*", ":", "-", "_"].map(
          (part) => (size: number) => `see Brain/entities/The${long(part, size)}x end`,
        ),
        ...["a", "a/", "[["].map((part) => (size: number) => `a/b ${long(part, size)}`),
        (size) => `Brain/${long("a/", size)}b ${long("(", size)}x`,
        (size) => `Brain/${long("a", size)} ${long("(", size)}x`,
        (size) => `see pref-a${long(".", size)}x and pref-b${long("_", size)}x`,
        (size) => long("Brain/entities/a((((((((((((( ", size),
      ];
      for (const build of texts) {
        // A view remembers the names of a text, so each measured call asks a new one.
        expectLinear(build, (each) => textShown(reachView(at.vault, REMOTE), each), 6_250, {
          maxSize: 50_000,
          minMs: 20,
          runs: 3,
        });
        const text = build(200_000);
        expect([text.slice(0, 40), textShown(refs, text)]).toEqual([text.slice(0, 40), true]);
      }
      for (const end of ["(", "'", "!!!!!", long("!"), ` ${long("(")}`]) {
        expect([
          end.slice(0, 9),
          textShown(refs, `see Brain/entities/The ${HIDDEN}${end}`),
        ]).toEqual([end.slice(0, 9), false]);
      }
    },
    LINEAR_TEST_TIMEOUT_MS,
  );

  test("a page that cannot be read may be the one a row is about", async () => {
    const { note, reconcile } = BRAIN_LOG_EVENT_KIND;
    const rows = async (spoil: (at: StoreEnv) => void): Promise<string[]> => {
      const at = brain("files");
      rule(at, "open");
      spoil(at);
      log(at, 1, note, { text: "about pref-open" });
      log(at, 2, note, { text: "about pref-byname" });
      log(at, 3, reconcile, { topic: "somewhere", preference: "[[pref-open]]" });
      const { events } = await query(at, REMOTE, { since: "2026-05-01" });
      return events.map((row: { body: Record<string, string> }) => row.body.text ?? row.body.topic);
    };
    const all = ["about pref-open", "about pref-byname", "somewhere"];
    expect(await rows(() => {})).toEqual(all);
    const inBrain = (at: StoreEnv, ...rest: string[]): string => join(at.vault, "Brain", ...rest);
    // A folder of signals holds no rule, and an id with a page is still told.
    const signals = (at: StoreEnv) => {
      const inbox = inBrain(at, "inbox");
      if (existsSync(inbox)) renameSync(inbox, inBrain(at, "inbox-before"));
      writeFileSync(inbox, "");
    };
    expect(await rows(signals)).toEqual([all[0]!]);
    // A folder in the place of a page cannot be read by anyone.
    const page = `pref-${HIDDEN}.md`;
    expect(await rows((at) => mkdirSync(inBrain(at, "preferences", page)))).toEqual([all[0]!]);
    // A folder that cannot be listed can also hold an earlier rule of any id.
    expect(
      await rows((at) => {
        const retired = inBrain(at, "retired");
        if (existsSync(retired)) renameSync(retired, inBrain(at, "retired-before"));
        writeFileSync(retired, "");
      }),
    ).toEqual([]);
  });

  test("the graph counts no link from a withheld page or row", async () => {
    const answers = async (hidden: boolean): Promise<string[]> => {
      const at = brain("files");
      rule(at, "member");
      const hub = rule(at, "hub");
      const members = ["member", "lost-a", "lost-b", "lost-c", "lost-d", "lost-e"];
      edit(hub, (text) => `${text}\n${members.map((slug) => `[[pref-${slug}]]`).join(" ")}\n`);
      if (hidden) {
        const page = rule(at, HIDDEN, { hidden: true });
        edit(page, (text) => `${text}\n[[pref-member]]\n`);
        log(at, 1, BRAIN_LOG_EVENT_KIND.applyEvidence, {
          preference: "[[pref-member]]",
          artifact: `[[pref-${HIDDEN}]]`,
          result: "applied",
          agent: "tester",
        });
        log(at, 2, BRAIN_LOG_EVENT_KIND.applyEvidence, {
          preference: "[[pref-nowhere]]",
          artifact: `[[pref-${HIDDEN}]]`,
          result: "applied",
          agent: "tester",
        });
        expect(await tool(at, LOCAL, "brain_doctor", {})).toContain("pref-nowhere");
        expect(await tool(at, REMOTE, "brain_doctor", {})).not.toContain("pref-nowhere");
      }
      const audit = await tool(at, REMOTE, "brain_moc_audit", { id: "pref-hub" });
      expect(audit).toContain("pref-member");
      const view = { view: "concept_synthesis", id: "pref-member" };
      const synthesis = await tool(at, REMOTE, "brain_analytics", view);
      expect(synthesis).toContain("pref-hub");
      if (hidden) {
        const local = await tool(at, LOCAL, "brain_analytics", view);
        expect(local).toContain(`pref-${HIDDEN}`);
        expect(local).toContain(`log-${DAY}`);
        expect(await tool(at, LOCAL, "brain_moc_audit", { id: "pref-hub" })).not.toBe(audit);
      }
      return [audit, synthesis.replace(/\d{4}-\d{2}-\d{2}T[\d:]+Z/gu, "<time>")];
    };
    expect(await answers(true)).toEqual(await answers(false));
  });

  test("a path that turns back leads to the page it ends at", async () => {
    const at = brain("files");
    for (const folder of ["notes", "."]) {
      const page = join(at.vault, folder, `${HIDDEN}.md`);
      mkdirSync(dirname(page), { recursive: true });
      writeFileSync(page, `---\nvisibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]\n---\nWords\n`);
    }
    const { note } = BRAIN_LOG_EVENT_KIND;
    log(at, 1, note, { text: `[[drafts/../notes/${HIDDEN}]]` });
    log(at, 2, note, { text: `read [[drafts/../notes/${HIDDEN}]] today` });
    log(at, 3, note, { text: `[[drafts/../${HIDDEN}]]` });
    log(at, 4, note, { text: "[[drafts/../notes/open]]" });
    const { events } = await query(at, REMOTE, { since: "2026-05-01" });
    expect(events.map((row: { body: { text: string } }) => row.body.text)).toEqual([
      "[[drafts/../notes/open]]",
    ]);
  });

  test("a row in the second of a retirement is still one of the retired rule", async () => {
    const at = brain("files");
    const first = rule(at, "again", { hidden: true, principle: `Words ${HIDDEN}` });
    log(at, 0, BRAIN_LOG_EVENT_KIND.dream, {
      run_id: "run-1",
      confirmed: [`[[pref-again|Words ${HIDDEN}]]`],
    });
    moveToRetired(at.vault, first, "stale-no-evidence", {
      now: new Date(`${DAY}T00:00:00Z`),
      retired_by: "[[Brain/log/x]]",
    });
    rule(at, "again", { made: `${DAY}T00:00:00Z`, principle: "Open words" });
    log(at, 1, BRAIN_LOG_EVENT_KIND.dream, {
      run_id: "run-2",
      confirmed: ["[[pref-again|Open words]]"],
    });
    const { events } = await query(at, REMOTE, { since: "2026-05-01" });
    expect(events.map((row: { body: { run_id: string } }) => row.body.run_id)).toEqual(["run-2"]);
  });

  test("a withheld rule made while an answer is worked out is withheld in it", async () => {
    const at = brain("files");
    rule(at, "open");
    const refs = reachView(at.vault, REMOTE);
    const rows = () => logEntriesAtReach(refs, readLogDay(at.vault, DAY).entries);
    log(at, 1, BRAIN_LOG_EVENT_KIND.note, { text: "[[pref-open]]" });
    expect(rows()).toHaveLength(1);
    rule(at, "late", { hidden: true, principle: `Words ${HIDDEN}` });
    log(at, 2, BRAIN_LOG_EVENT_KIND.note, { text: `[[pref-late|Words ${HIDDEN}]]` });
    expect(rows()).toHaveLength(1);
  });

  test("a gap in the numbers of its pages hides no later one", async () => {
    const at = brain("files");
    const pages = usedAgain(at, [false, false, true], true);
    renameSync(pages[1]!, join(at.vault, "moved.md"));
    expect(await rowsAgain(at, REMOTE)).not.toContain(`apply-evidence ${HIDDEN} 2`);
    expect(await rowsAgain(at, REMOTE)).toContain("apply-evidence shown 0");
  });

  test("a page without its dates withholds the rows of its slug", async () => {
    for (const field of ["created_at", "retired_at"]) {
      const at = brain("files");
      const [, withheld] = usedAgain(at, [false, true], true);
      edit(withheld!, (text) => text.replace(new RegExp(`^${field}: .*\n`, "mu"), ""));
      expect([field, await rowsAgain(at, REMOTE)]).toEqual([field, []]);
    }
  });

  test("a rule whose own name ends in a number is no later page of another", async () => {
    const at = brain("files");
    // `ret-tea-2` is the page of `tea-2`, and `ret-cup-2` the second one of `cup`.
    retire(at, rule(at, "tea-2", { hidden: true }), "[[Brain/log/x]]");
    rule(at, "tea");
    const twice = (made: string, hidden: boolean): void => {
      moveToRetired(at.vault, rule(at, "cup", { made, hidden }), "stale-no-evidence", {
        now: new Date(made.replace("T00", "T01")),
        retired_by: "[[Brain/log/x]]",
        keepRetired: true,
      });
    };
    twice(dayOf(1), false);
    twice(dayOf(2), true);
    rule(at, "cup-2", { made: dayOf(1) });
    log(at, 1, BRAIN_LOG_EVENT_KIND.note, { text: "about pref-tea" });
    log(at, 2, BRAIN_LOG_EVENT_KIND.note, { text: "about pref-tea-2" });
    log(at, 3, BRAIN_LOG_EVENT_KIND.note, { text: "about pref-cup" });
    log(at, 4, BRAIN_LOG_EVENT_KIND.note, { text: "about pref-cup-2" });
    log(at, 5, BRAIN_LOG_EVENT_KIND.note, { text: "about ret-cup-2" });
    const { events } = await query(at, REMOTE, { since: "2026-05-01" });
    expect(events.map((row: { body: { text: string } }) => row.body.text)).toEqual([
      "about pref-tea",
      "about pref-cup-2",
    ]);
  });

  test.each(["live", "retired"])("a slug with two pages, the %s one withheld", async (withheld) => {
    const at = brain("files");
    retire(at, rule(at, "twice", { hidden: withheld === "retired" }), "[[Brain/log/x]]");
    rule(at, "twice", { hidden: withheld === "live" });
    const open = withheld === "live" ? "ret-twice" : "pref-twice";
    const other = withheld === "live" ? "pref-twice" : "ret-twice";
    expect((await query(at, REMOTE, { topic: "twice" }))["preference"].id).toBe(open);
    const { items } = await query(at, REMOTE, { ids: [open, other] });
    expect(items.map((row: { found: boolean }) => row.found)).toEqual([true, false]);
    expect(await tool(at, REMOTE, "brain_query", { preference: other })).toContain(
      "no preference or retired entry found",
    );
    const page = await answer(at, REMOTE, "resources/read", { uri: "o2b://preference/twice" });
    if (withheld === "retired") expect(page).toContain("Principle of twice");
  });

  test("the fields and the page of an open rule name no withheld page", async () => {
    const at = brain("files");
    rule(at, HIDDEN, { hidden: true });
    rule(at, "second");
    const page = rule(at, "open");
    addField(page, `supersedes: "[[pref-${HIDDEN}]]"`);
    addField(page, `aliases: [pref-${HIDDEN}, pref-second]`);
    for (const relation of DEFAULT_RELATION_TYPES) {
      addField(
        page,
        `${relation}: ${relation === "related" ? `[pref-${HIDDEN}]` : `pref-${HIDDEN}`}`,
      );
    }
    addField(page, `merged_into: pref-${HIDDEN}`);
    edit(
      page,
      (text) =>
        `${text}\n## Recent applications\n\n- [[pref-${HIDDEN}]]\n  * [[pref-${HIDDEN}]]\n- [[pref-second]]\n`,
    );
    const raw = signal(at, "open", { raw: `He said [[pref-${HIDDEN}]] and [[pref-second]].` });
    expect(existsSync(raw)).toBe(true);
    const { preference } = await query(at, REMOTE, { preference: "pref-open" });
    expect(preference.aliases).toEqual(["pref-second"]);
    expect(preference).not.toHaveProperty("supersedes");
    const { signals } = await query(at, REMOTE, { topic: "open" });
    expect(signals[0].raw).toContain("He said (link withheld) and [[pref-second]].");
    const text = await answer(at, REMOTE, "resources/read", { uri: "o2b://preference/open" });
    expect(text).toContain("[[pref-second]]");
    expect(text).not.toContain(HIDDEN);
    // A line of evidence goes whole, whatever mark its list has.
    expect(text).not.toContain("(link withheld)");
    expect(await query(at, LOCAL, { preference: "pref-open" })).toMatchObject({
      preference: { supersedes: `[[pref-${HIDDEN}]]`, aliases: [`pref-${HIDDEN}`, "pref-second"] },
    });
  });

  test("the declared id of a withheld page is no name a row gives", async () => {
    const at = brain("files");
    const page = rule(at, HIDDEN, { hidden: true });
    edit(page, (text) => text.replace(`id: pref-${HIDDEN}`, "id: pref-byname"));
    log(at, 1, BRAIN_LOG_EVENT_KIND.note, { text: "about pref-byname" });
    log(at, 2, BRAIN_LOG_EVENT_KIND.note, { text: "about pref-nowhere" });
    const { events } = await query(at, REMOTE, { since: "2026-05-01" });
    expect(events.map((row: { body: { text: string } }) => row.body.text)).toEqual([
      "about pref-nowhere",
    ]);
  });

  test("a page that holds the id of another rule is not that rule", async () => {
    const at = brain("files");
    const first = rule(at, "first");
    rule(at, "second");
    edit(first, (text) => text.replace("id: pref-first", "id: pref-second"));
    for (const reach of [LOCAL, REMOTE]) {
      expect((await query(at, reach, { ids: ["pref-first"] }))["items"]).toEqual([
        { id: "pref-first", found: false },
      ]);
      const one = await tool(at, reach, "brain_query", { preference: "pref-first" });
      expect(one).toContain("no preference or retired entry found for id 'pref-first'");
    }
    for (const reach of [LOCAL, REMOTE]) {
      expect((await query(at, reach, { topic: "first" }))["preference"]).toBeNull();
      expect((await query(at, reach, { topic: "second" }))["preference"].id).toBe("pref-second");
    }
    // The log is read for both spellings of an id, so the other one is no way around.
    const third = retire(at, rule(at, "third"), "[[Brain/log/x]]");
    edit(third, (text) => text.replace("id: ret-third", "id: ret-second"));
    for (const reach of [LOCAL, REMOTE]) {
      const one = await tool(at, reach, "brain_query", { preference: "ret-third" });
      expect(one).toContain("no preference or retired entry found for id 'ret-third'");
      expect((await query(at, reach, { topic: "third" }))["preference"]).toBeNull();
    }
    // An id no page has names no other rule, so the page is served.
    edit(first, (text) => text.replace("id: pref-second", "id: pref-nowhere"));
    for (const reach of [LOCAL, REMOTE]) {
      const page = await answer(at, reach, "resources/read", { uri: "o2b://preference/first" });
      expect(page).toContain("Principle of first");
    }
  });

  test("an id that ends like a file name leads to the page it names", async () => {
    const at = brain("files");
    const withheld = rule(at, "x", { topic: "elsewhere", hidden: true });
    edit(withheld, (text) => text.replace("id: pref-x", "id: pref-x.md"));
    renameSync(withheld, join(dirname(withheld), "pref-x.md.md"));
    edit(rule(at, "door"), (text) => text.replace("id: pref-door", "id: pref-x.md"));
    writeFileSync(join(at.vault, "pref-x.md"), "Open\n");
    // An old id that names no page withholds nothing.
    edit(rule(at, "moved"), (text) => text.replace("id: pref-moved", "id: pref-former.md"));
    expect(await query(at, REMOTE, { topic: "door" })).toMatchObject({
      mode: "topic",
      preference: null,
    });
    expect((await query(at, REMOTE, { topic: "moved" }))["preference"].topic).toBe("moved");
    expect((await query(at, LOCAL, { topic: "door" }))["preference"]).toBeNull();
  });

  test("a text is prepared for the page it was read from, whatever id that declares", async () => {
    const at = brain("files");
    const region = "<private>\n## Raw\n\nzzsecretwordszz\n</private>\n";
    const id = "sig-2026-05-01-first";
    const first = signal(at, "first", { topic: "door" });
    const second = signal(at, "second", { topic: "elsewhere" });
    edit(first, (text) => `${text.slice(0, text.indexOf("\n---\n") + 5)}\n${region}`);
    edit(first, (text) => text.replace(`id: ${id}`, `id: ${idOf(second)}`));
    const byTopic = await query(at, REMOTE, { topic: "door" });
    expect(byTopic["signals"]).toHaveLength(1);
    expect(JSON.stringify(byTopic)).not.toContain("zzsecretwordszz");
    const contributions = await tool(at, REMOTE, "brain_agent_query", {});
    expect(contributions).toContain(idOf(second));
    expect(contributions).not.toContain("zzsecretwordszz");
    // The channel of the page decides how its words are framed.
    const made = rule(at, "made");
    addField(made, "origin_channel: cli");
    const other = rule(at, "other", { topic: "elsewhere" });
    edit(other, (text) => text.replace("id: pref-other", "id: pref-nowhere"));
    const framed = async (args: Record<string, unknown>): Promise<string> =>
      (await query(at, REMOTE, args))["preference"].principle;
    expect(await framed({ topic: "made" })).toBe("Principle of made");
    expect(await framed({ topic: "elsewhere" })).toContain("unverified provenance");
    const page = (topic: string): Promise<string> =>
      answer(at, REMOTE, "resources/read", { uri: `o2b://rule-topic/${topic}` });
    expect(await page("made")).not.toContain("unverified provenance");
    expect(await page("elsewhere")).toContain("unverified provenance");
    edit(second, (text) => text.replace(/^origin_channel: .*\n/mu, ""));
    addField(second, "origin_channel: cli");
    const { contributions: rows } = JSON.parse(
      await tool(at, REMOTE, "brain_agent_query", { kind: "signal" }),
    ).structuredContent;
    const framedRows = rows.filter((row: { readonly text: string }) =>
      row.text.includes("unverified provenance"),
    );
    expect(rows).toHaveLength(2);
    expect(framedRows).toHaveLength(1);
  });

  test("the page of a topic quotes no signal that shares the id of a withheld one", async () => {
    const at = brain("files");
    rule(at, "open");
    const id = "sig-2026-05-01-dot";
    const inbox = signal(at, "dot", { topic: "open", hidden: true });
    const text = readFileSync(inbox, "utf8").replace(`id: ${id}`, `id: ${id}.md`);
    writeFileSync(join(dirname(inbox), `${id}.md.md`), text);
    const processed = join(dirname(inbox), "processed");
    mkdirSync(processed, { recursive: true });
    writeFileSync(
      join(processed, `${id}.md.md`),
      text.replaceAll(REMOTE_DENY_VISIBILITY_TOKEN, "public"),
    );
    writeFileSync(join(at.vault, `${id}.md`), "Open\n");
    const uri = "o2b://rule-topic/open";
    expect(await answer(at, REMOTE, "resources/read", { uri })).not.toContain("Words of dot");
    const local = await answer(at, LOCAL, "resources/read", { uri });
    expect(local).toContain("Strongest objection");
    expect(local).toContain("Words of dot");
  });
});
