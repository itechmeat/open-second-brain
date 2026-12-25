/**
 * What a remote reader is told about a page marked private, a page whose mark
 * cannot be read, and an open page that links to either: every tool and every
 * resource the server lists is asked. A tool or a resource that is added
 * without an answer in `remote-reader-answers.ts` fails here.
 *
 * Refusals are compared too: "not found" for a page that is nowhere and
 * "private" for one that is there would tell the reader that it is there.
 */

import { beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { JSONRPC_VERSION, METHOD_NOT_FOUND } from "../../src/core/serving/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { buildToolTable } from "../../src/mcp/tools.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import { PROBE_ENTRIES } from "../helpers/tool-probe-catalogue.ts";
import {
  REMOTE_READER_ANSWERS,
  REMOTE_RESOURCE_ANSWERS,
  type RemoteReaderAnswer,
} from "./remote-reader-answers.ts";
import {
  ABSENT,
  AFTER_REGION,
  MARKS,
  MARK_KINDS,
  REGION_NAMES,
  REGION_PAGE,
  REGION_WORDS,
  SECOND_VAULT_PAGE,
  WORDS,
  callTool,
  markdownFiles,
  request,
  seedRemoteReaderVault,
  type MarkKind,
  type RemoteReaderVault,
} from "./remote-reader-fixture.ts";

pinHome("o2b-remote-reader-");
const makeTemp = tempDirs();
const SEED_TIMEOUT_MS = 120_000;
const SWEEP_TIMEOUT_MS = 300_000;

let at: RemoteReaderVault;
beforeAll(async () => {
  at = await seedRemoteReaderVault(makeTemp("o2b-remote-reader-"));
}, SEED_TIMEOUT_MS);

/** An answer without what differs from call to call: the name asked for, times, ids and tallies of events. */
function comparable(answer: string, name: string): string {
  return answer
    .replaceAll(name, "NAME")
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/gu, "TIME")
    .replace(/[0-9a-f]{12,}/gu, "HASH")
    .replace(/ws-[\d-]+/gu, "SESSION")
    .replace(/\d{8,}/gu, "NUMBER")
    .replace(/(\\?"events\\?": ?)\d+/gu, "$1COUNT");
}

const namedIn = (answer: string): string[] =>
  MARK_KINDS.filter((kind) => answer.includes(MARKS[kind]));

type Ask = (reach: TransportReach) => Promise<string>;
type AskFor = (reach: TransportReach, name: string) => Promise<string>;

/** A call of the tables and the kinds it has to meet at local reach. */
interface TableCall<A> {
  readonly label: string;
  readonly ask: A;
  readonly meets: ReadonlyArray<MarkKind>;
}
type FixedCall = TableCall<Ask>;
type NamedCall = TableCall<AskFor>;

const meetsOf = (answer: RemoteReaderAnswer): ReadonlyArray<MarkKind> =>
  answer.untaggedOnly === true ? ["unclear"] : MARK_KINDS;

/** The marks an answer below local reach carries, as lines of a report; none is the rule. */
async function leaks(label: string, ask: Ask): Promise<string[]> {
  return namedIn(await ask(TRANSPORT_REACH.remote)).map((kind) => `${label} names ${kind}`);
}

/** Without this half a call that never meets the pages would pass for one that hides them. */
async function misses({ label, ask, meets }: FixedCall): Promise<string[]> {
  const named = namedIn(await ask(TRANSPORT_REACH.local));
  return meets
    .filter((kind) => !named.includes(kind))
    .map((kind) => `${label} never meets ${kind}`);
}

/** The kinds whose page answers other than a page that is nowhere does. */
async function differing(reach: TransportReach, ask: AskFor): Promise<string[]> {
  const absent = comparable(await ask(reach, ABSENT), ABSENT);
  const kinds: string[] = [];
  for (const kind of MARK_KINDS) {
    const mark = MARKS[kind];
    if (comparable(await ask(reach, mark), mark) !== absent) kinds.push(kind);
  }
  return kinds;
}

const TOOLS = buildToolTable("full");
const WRITERS = new Set(TOOLS.filter((tool) => tool.kind === "write").map((tool) => tool.name));
/**
 * Readers first, then the writers as the table has them: a record a remote
 * caller files from a marked page is held like the page, so what a writer
 * leaves behind must not stand between two answers that are compared.
 */
const ORDERED = Object.entries(REMOTE_READER_ANSWERS).toSorted(
  ([a], [b]) => Number(WRITERS.has(a)) - Number(WRITERS.has(b)),
);

const readUri = async (
  of: RemoteReaderVault,
  reach: TransportReach,
  uri: string,
): Promise<string> => JSON.stringify(await request(of, reach, "resources/read", { uri }));

test("every tool the server lists has an answer, and no answer outlives its tool", () => {
  expect(Object.keys(REMOTE_READER_ANSWERS).toSorted()).toEqual(
    TOOLS.map((tool) => tool.name).toSorted(),
  );
});

test("every resource the server lists has an answer, and prompts are served by no one", async () => {
  const listed = await request(at, TRANSPORT_REACH.remote, "resources/list", {});
  const templates = await request(at, TRANSPORT_REACH.remote, "resources/templates/list", {});
  const addresses = [
    ...(listed.result!["resources"] as ReadonlyArray<{ uri: string }>).map(({ uri }) => uri),
    ...(templates.result!["resourceTemplates"] as ReadonlyArray<{ uriTemplate: string }>).map(
      ({ uriTemplate }) => uriTemplate,
    ),
  ];
  expect(Object.keys(REMOTE_RESOURCE_ANSWERS).toSorted()).toEqual(addresses.toSorted());
  // Once one of these is served it needs a table of its own here.
  for (const method of ["prompts/list", "prompts/get", "completion/complete"]) {
    const answer = await request(at, TRANSPORT_REACH.remote, method, {});
    expect(answer.error?.["code"], method).toBe(METHOD_NOT_FOUND);
  }
});

test("an answer says something, and a file it names covers the tool", () => {
  for (const [name, answer] of Object.entries({
    ...REMOTE_READER_ANSWERS,
    ...REMOTE_RESOURCE_ANSWERS,
  })) {
    expect(Object.values(answer).flat().length, name).toBeGreaterThan(0);
    const file = "test" in answer ? answer.test : undefined;
    if (file === undefined) continue;
    const path = join(import.meta.dir, file);
    expect(existsSync(path), file).toBe(true);
    expect(readFileSync(path, "utf8"), file).toContain(name);
  }
});

test("the answer to a new connection names no marked page", async () => {
  const ask: Ask = async (reach) =>
    JSON.stringify(await request(at, reach, "initialize", { protocolVersion: "2025-06-18" }));
  expect(await leaks("initialize", ask)).toEqual([]);
});

/** Every call of the tables that lists. */
function fixedCalls(of = at): FixedCall[] {
  const calls: FixedCall[] = [];
  for (const { lists } of Object.values(REMOTE_RESOURCE_ANSWERS)) {
    for (const uri of lists ?? []) {
      calls.push({ label: uri, ask: (reach) => readUri(of, reach, uri), meets: MARK_KINDS });
    }
  }
  for (const [name, answer] of ORDERED) {
    for (const list of answer.lists ?? []) {
      const args = typeof list === "function" ? list(of) : list;
      calls.push({
        label: `${name} ${JSON.stringify(args)}`,
        ask: (reach) => callTool(of, reach, name, args),
        meets: meetsOf(answer),
      });
    }
  }
  return calls;
}

/** Every call of the tables that names one page. */
function namedCalls(of = at): NamedCall[] {
  const calls: NamedCall[] = [];
  for (const { pages } of Object.values(REMOTE_RESOURCE_ANSWERS)) {
    for (const uriOf of pages ?? []) {
      const ask: AskFor = (reach, page) => readUri(of, reach, uriOf(page));
      calls.push({ label: uriOf("NAME"), ask, meets: MARK_KINDS });
    }
  }
  for (const [name, answer] of ORDERED) {
    for (const argsFor of answer.pages ?? []) {
      calls.push({
        label: `${name} ${JSON.stringify(argsFor("NAME"))}`,
        ask: (reach, page) => callTool(of, reach, name, argsFor(page)),
        meets: meetsOf(answer),
      });
    }
  }
  return calls;
}

test(
  "no list names a marked page to a remote reader",
  async () => {
    const found: string[] = [];
    for (const { label, ask } of fixedCalls()) found.push(...(await leaks(label, ask)));
    for (const [address, answer] of Object.entries(REMOTE_RESOURCE_ANSWERS)) {
      if (answer.never === undefined) continue;
      found.push(...(await leaks(address, (reach) => readUri(at, reach, address))));
    }
    expect(found).toEqual([]);
  },
  SWEEP_TIMEOUT_MS,
);

test(
  "a marked page asked for by name answers a remote reader like a page that is nowhere",
  async () => {
    const found: string[] = [];
    for (const { label, ask } of namedCalls()) {
      const kinds = await differing(TRANSPORT_REACH.remote, ask);
      found.push(...kinds.map((kind) => `${label} tells ${kind} from absent`));
    }
    expect(found).toEqual([]);
  },
  SWEEP_TIMEOUT_MS,
);

test(
  "a refused call that names a page says the same of a marked one and of one that is nowhere",
  async () => {
    const found: string[] = [];
    for (const { name, inputSchema } of TOOLS) {
      const declared = Object.keys((inputSchema["properties"] ?? {}) as Record<string, unknown>);
      const ask: AskFor = (reach, page) => {
        const args = Object.fromEntries(declared.map((key) => [key, `notes/${page}.md`]));
        return callTool(at, reach, name, { ...args, not_an_argument: page });
      };
      expect(answers(await ask(TRANSPORT_REACH.remote, ABSENT)), name).toBe(false);
      const kinds = await differing(TRANSPORT_REACH.remote, ask);
      found.push(...kinds.map((kind) => `${name} tells ${kind} from absent`));
    }
    expect(found).toEqual([]);
  },
  SWEEP_TIMEOUT_MS,
);

test(
  "the calls of the probe catalogue name no marked page either",
  async () => {
    // A vault of its own: these calls write, and the other tests compare what is there.
    const own = await seedRemoteReaderVault(makeTemp("o2b-remote-reader-"));
    const found: string[] = [];
    for (const { name, calls } of PROBE_ENTRIES) {
      for (const { args } of calls) {
        const given = typeof args === "function" ? args(own.vault) : args;
        const ask: Ask = (reach) => callTool(own, reach, name, given);
        found.push(...(await leaks(`${name} ${JSON.stringify(given)}`, ask)));
      }
    }
    expect(found).toEqual([]);
  },
  SWEEP_TIMEOUT_MS,
);

test(
  "the same calls do meet the marked pages at local reach",
  async () => {
    const found: string[] = [];
    for (const call of fixedCalls()) found.push(...(await misses(call)));
    for (const { label, ask, meets } of namedCalls()) {
      const kinds = await differing(TRANSPORT_REACH.local, ask);
      for (const kind of meets) {
        if (!kinds.includes(kind)) found.push(`${label} cannot tell ${kind} from absent`);
      }
    }
    expect(found).toEqual([]);
  },
  SWEEP_TIMEOUT_MS,
);

/** The searches that cut a window out of a page around the word they look for. */
const windowsOn = (word: string): ReadonlyArray<readonly [string, Record<string, unknown>]> => [
  ["brain_search", { query: word, limit: 20 }],
  ["brain_search", { query: word, limit: 20, disclosure: "cards" }],
  ["brain_search", { query: word, limit: 20, evidence_pack: true, explain: true }],
  ["brain_search", { query: word, limit: 20, global: true }],
  ["brain_search", { query: word, limit: 20, global: true, disclosure: "cards" }],
  ["brain_search", { query: word, limit: 20, global: true, evidence_pack: true, explain: true }],
  ["brain_deep_synthesis", { topic: word }],
  ["brain_unlinked_mentions", { id: "pref-shared" }],
];

/** The words of a region an answer holds, without those the caller asked with. */
const regionWordsIn = (answer: string, asked = ""): string[] =>
  [...REGION_WORDS, ...REGION_NAMES].filter(
    (word) => !asked.includes(word) && answer.includes(word),
  );

/** The notes that hold the text of a private region now. */
const pagesWithRegion = (vault: string): Set<string> =>
  new Set(
    markdownFiles(vault).filter((abs) => readFileSync(abs, "utf8").includes(REGION_WORDS[1])),
  );

/** Whether an answer is one, and not a refusal. */
function answers(answer: string): boolean {
  const { result } = JSON.parse(answer) as { result?: { isError?: boolean } };
  return result !== undefined && result.isError !== true;
}

test(
  "what stands in a private region of an open page reaches no remote reader and stays there",
  async () => {
    const own = await seedRemoteReaderVault(makeTemp("o2b-remote-reader-"), { regions: true });
    const { local, remote } = TRANSPORT_REACH;
    const found: string[] = [];
    const lost: string[] = [];
    const heard = new Set<string>();
    let around = 0;
    let foreign = 0;
    let holding = pagesWithRegion(own.vault);
    const look = (label: string, answer: string, asked?: string): void => {
      found.push(...regionWordsIn(answer, asked).map((word) => `${label} shows ${word}`));
      if (answer.includes(AFTER_REGION)) around += 1;
      if (answer.includes(SECOND_VAULT_PAGE) && answer.includes(AFTER_REGION)) foreign += 1;
      if (answers(answer)) heard.add(label.split(" ", 1)[0]!);
      const now = pagesWithRegion(own.vault);
      for (const page of holding) if (!now.has(page)) lost.push(`${label} took it out of ${page}`);
      holding = now;
    };
    const greeting = await request(own, remote, "initialize", { protocolVersion: "2025-06-18" });
    look("initialize", JSON.stringify(greeting));
    // First of all, while the index still holds what the pages do: the calls below write.
    for (const word of REGION_WORDS) {
      for (const [name, args] of windowsOn(word)) {
        look(`${name} ${word}`, await callTool(own, remote, name, args), word);
      }
      const shown = await callTool(own, local, "brain_search", { query: word, limit: 20 });
      expect(regionWordsIn(shown, word), word).not.toEqual([]);
    }
    for (const [name, { asks }] of Object.entries(REMOTE_READER_ANSWERS)) {
      for (const args of asks ?? []) {
        look(`${name} ${JSON.stringify(args)}`, await callTool(own, remote, name, args));
      }
    }
    for (const { label, ask } of fixedCalls(own)) look(label, await ask(remote));
    for (const { label, ask } of namedCalls(own)) look(label, await ask(remote, REGION_PAGE));
    for (const { name, calls } of PROBE_ENTRIES) {
      for (const { args } of calls) {
        const given = typeof args === "function" ? args(own.vault) : args;
        look(`${name} ${JSON.stringify(given)}`, await callTool(own, remote, name, given));
      }
    }
    expect(found).toEqual([]);
    expect(lost).toEqual([]);
    // The rest of the page does arrive, or nothing was looked at.
    expect(around).toBeGreaterThan(10);
    expect(foreign).toBeGreaterThan(0);
    const unheard = Object.entries(REMOTE_READER_ANSWERS)
      .filter(([name, { silent }]) => !heard.has(name) && silent === undefined)
      .map(([name]) => name);
    expect(unheard).toEqual([]);

    // A cut answer is fetched back whole from the server that cut it.
    const server = new MCPServer(
      { vault: own.vault, configPath: own.configPath },
      { reach: remote },
    );
    const ask = async (name: string, args: Record<string, unknown>): Promise<string> =>
      JSON.stringify(
        await server.handleRequest({
          jsonrpc: JSONRPC_VERSION,
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      );
    const cutAnswer = await ask("brain_search", { query: WORDS, limit: 50, evidence_pack: true });
    const id = /artifact_id\\?": ?\\?"([0-9a-f]+)/u.exec(cutAnswer)?.[1];
    const whole = await ask("brain_artifact_get", { artifact_id: id });
    expect(answers(whole), whole.slice(0, 300)).toBe(true);
    expect(whole).toContain(AFTER_REGION);
    expect(regionWordsIn(whole)).toEqual([]);

    // A page of another vault that cannot be read any more gives no text.
    const [word] = REGION_WORDS;
    const search = { query: word, limit: 20, global: true };
    const seen = await callTool(own, remote, "brain_search", search);
    expect(seen).toContain(SECOND_VAULT_PAGE);
    rmSync(join(own.vault, "..", "second", "notes", `${SECOND_VAULT_PAGE}.md`));
    const gone = await callTool(own, remote, "brain_search", search);
    expect(regionWordsIn(gone, word)).toEqual([]);
  },
  SWEEP_TIMEOUT_MS,
);

test(
  "a token that may only read is told no more than any other remote reader",
  async () => {
    const seeded = await seedRemoteReaderVault(makeTemp("o2b-remote-reader-"), { regions: true });
    const own: RemoteReaderVault = {
      ...seeded,
      identity: { agent: "reader", via: "token", readOnly: true },
    };
    const { remote } = TRANSPORT_REACH;
    const found: string[] = [];
    const heard = new Set<string>();
    const look = async (label: string, ask: Ask): Promise<void> => {
      const answer = await ask(remote);
      if (answers(answer)) heard.add(label.split(" ", 1)[0]!);
      found.push(...namedIn(answer).map((kind) => `${label} names ${kind}`));
      found.push(...regionWordsIn(answer).map((word) => `${label} shows ${word}`));
    };
    await look("initialize", async (reach) =>
      JSON.stringify(await request(own, reach, "initialize", { protocolVersion: "2025-06-18" })),
    );
    for (const { label, ask } of fixedCalls(own)) await look(label, ask);
    for (const [name, { asks }] of Object.entries(REMOTE_READER_ANSWERS)) {
      for (const args of asks ?? []) {
        await look(`${name} ${JSON.stringify(args)}`, (reach) => callTool(own, reach, name, args));
      }
    }
    for (const { label, ask } of namedCalls(own)) {
      await look(label, (reach) => ask(reach, REGION_PAGE));
      const kinds = await differing(remote, ask);
      found.push(...kinds.map((kind) => `${label} tells ${kind} from absent`));
    }
    expect(found).toEqual([]);
    // The digests are rendered for such a reader, and the tools that read do answer.
    for (const name of ["initialize", "brain_context", "brain_search", "o2b://lessons"]) {
      expect([...heard]).toContain(name);
    }
    expect(heard.size).toBeGreaterThan(30);
  },
  SWEEP_TIMEOUT_MS,
);
