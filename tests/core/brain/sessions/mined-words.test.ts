/**
 * What the miners read of a turn: `minedWords` and `minedPrompt` through the
 * door of the sessions module, and the import that asks them.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { appendFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { computeDedupHash } from "../../../../src/core/brain/dedup-hash.ts";
import { brainDirs } from "../../../../src/core/brain/paths.ts";
import {
  importSession,
  minedPrompt,
  minedWords,
} from "../../../../src/core/brain/sessions/index.ts";
import { openClaims } from "../../../../src/core/claims/index.ts";
import { defaultConfigPath, readDeviceId } from "../../../../src/core/config.ts";
import { openInstall } from "../../../../src/core/install/index.ts";
import { hideCredentials } from "../../../../src/core/redactor.ts";
import { openRules } from "../../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../../src/core/runtime/index.ts";
import { normalizeForDedup, personWords } from "../../../../src/core/text/index.ts";
import { FAKE_VENDOR_KEY, fakeCredential } from "../../../helpers/fake-credentials.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { pinHome } from "../../../helpers/temp-dir.ts";

pinHome("o2b-mined-words-home-");
const { extractFacts } = await openClaims().extraction();
const { parseSignal } = await openRules().signals();
const { bootstrapBrain } = await openInstall().brain();

const HIDDEN = "***REDACTED***";
const HOST = "https://host.example/inside";
const MINE = "https://mine.example/typed";

describe("which turn holds words of the person", () => {
  const user = { role: "user", text: `see ${MINE}` } as const;

  test("a typed turn does; one the host wrote or a delegated agent received does not", () => {
    expect(minedWords(user)).toBe(user.text);
    expect(minedWords({ ...user, inserted: true })).toBeNull();
    expect(minedWords({ ...user, sidechain: true })).toBeNull();
    expect(minedWords({ ...user, agentId: "a-1" })).toBeNull();
    expect(minedWords({ role: "user" })).toBeNull();
    expect(minedWords({ role: "user", text: " \n" })).toBeNull();
  });

  test("a notification that carries no mark is left out by its text", () => {
    const text = `<task-notification>\n<result>${HOST}</result>\n</task-notification>`;
    expect(minedWords({ role: "user", text })).toBeNull();
  });

  test("a turn of the assistant is read whole, a delegated one too, without sign-in secrets", () => {
    const text = `<system-reminder>${HOST}</system-reminder>\npassword: kept as today`;
    expect(minedWords({ role: "assistant", text, sidechain: true, agentId: "a-1" })).toBe(text);
    expect(minedWords({ role: "assistant", text: "Your verification code is 483920." })).toBe(
      `Your verification code is ${HIDDEN}.`,
    );
  });

  test("private regions stay for the miners that must see them", () => {
    const text = `a <private>key ${FAKE_VENDOR_KEY}</private> b`;
    expect(minedPrompt(text)).toBe(`a <private>key ${HIDDEN}</private> b`);
  });

  test("a label and a value a removed block stood between are hidden together", () => {
    const value = fakeCredential("hunter", "2-Qx81");
    const words = minedPrompt(`password=\n<system-reminder>x</system-reminder>\n${value} it is`);
    expect(words).toContain("password=");
    expect(words).not.toContain(value);
  });
});

const TAGS = [
  "system-reminder",
  "untrusted_source",
  "task-notification",
  "command-name",
  "command-message",
  "command-args",
  "local-command-caveat",
  "local-command-stdout",
  "local-command-stderr",
  "bash-input",
  "bash-stdout",
  "bash-stderr",
  "pasted_content",
  "private",
];
/** Tags of hosts and of private regions, whole, cut and out of place. */
const tag = fc
  .tuple(
    fc.constantFrom("<", "<", "</"),
    fc.constantFrom(...TAGS, "private", "private"),
    fc.constantFrom(">", ">", ">", ' id="1">', " ", ""),
  )
  .map((parts) => parts.join(""));
const secret = fc.constantFrom(
  "password=",
  "password: ",
  'password="',
  "_tail12",
  "token:\n",
  "secret: |\n  ",
  "Authorization: Bearer ",
  "Cookie: ",
  "sid=abc12345678901234; a=b",
  "--password ",
  '{"password":"',
  '"}',
  "'",
  FAKE_VENDOR_KEY,
  "https://user:hunter2@h.example/x",
  "https://app.example/login?token=Ab12Cd34Ef56Gh78Ij90",
  "your verification code is ",
  "483920",
  "hunter2",
  HIDDEN,
);
const plain = fc.constantFrom(
  "mine",
  "\n",
  "\n",
  "\r\n",
  " ",
  "  ",
  ", ",
  "- ",
  "---\n",
  "```\n",
  MINE,
);
const anyText = fc
  .array(
    fc.oneof(
      { weight: 3, arbitrary: plain },
      { weight: 2, arbitrary: tag },
      { weight: 2, arbitrary: secret },
    ),
    { maxLength: 12 },
  )
  .map((parts) => parts.join(""));

test("hiding twice is hiding once, and a text that waited hidden gives the same words", async () => {
  const seen = { hidden: 0, region: 0, block: 0, both: 0, nothing: 0 };
  await fc.assert(
    fc.property(anyText, (text) => {
      const hidden = hideCredentials(text);
      const words = minedPrompt(text);
      const isHidden = hidden !== text;
      const cut = personWords(text) !== text;
      if (isHidden) seen.hidden++;
      if (isHidden && text.includes("<private>")) seen.region++;
      if (cut) seen.block++;
      if (cut && isHidden) seen.both++;
      if (words === null) seen.nothing++;
      expect(hideCredentials(hidden)).toBe(hidden);
      expect(minedPrompt(hidden)).toBe(words);
      expect(words === null).toBe(personWords(text) === null);
      if (words !== null) expect(minedPrompt(words)).toBe(words);
      if (!isHidden && !cut) expect(words).toBe(text);
    }),
    { numRuns: 20_000 },
  );
  expect(seen.hidden).toBeGreaterThan(2000);
  expect(seen.region).toBeGreaterThan(300);
  expect(seen.block).toBeGreaterThan(1000);
  expect(seen.both).toBeGreaterThan(300);
  expect(seen.nothing).toBeGreaterThan(300);
  // About 1.5 s on its own; a loaded machine takes longer than the default of 5 s.
}, 60_000);

test("no tag is lost or made by hiding", async () => {
  const whole = new RegExp(`</?(?:${TAGS.join("|")})(?=[\\s<>]|$)`, "g");
  const tags = (text: string): string => (text.match(whole) ?? []).join(" ");
  await fc.assert(
    fc.property(anyText, (text) => expect(tags(hideCredentials(text))).toBe(tags(text))),
    { numRuns: 5000 },
  );
});

describe("the import asks for the person's words", () => {
  let root: string;
  let vault: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "o2b-mined-words-"));
    vault = join(root, "vault");
    bootstrapBrain(vault);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  interface Line {
    readonly text: string;
    readonly role?: "user" | "assistant";
    readonly marks?: Record<string, unknown>;
  }

  function transcript(name: string, lines: ReadonlyArray<Line>): string {
    const path = join(root, name);
    const rows = lines.map((line, i) => ({
      parentUuid: null,
      sessionId: "s-1",
      entrypoint: "cli",
      uuid: `u-${i}`,
      timestamp: "2026-11-02T12:00:00.000Z",
      type: line.role ?? "user",
      message: { role: line.role ?? "user", content: line.text },
      ...line.marks,
    }));
    writeFileSync(path, rows.map((row) => JSON.stringify(row)).join("\n") + "\n", "utf8");
    return path;
  }

  const run = (path: string) =>
    importSession(vault, path, {
      policy: testRulePolicy,
      configPath: defaultConfigPath(),
      env: process.env,
      agent: "tester",
      now: new Date("2026-11-03T10:00:00Z"),
      platformDirsEnv: processDirsEnv(),
      readDeviceId,
    });

  const signals = () => {
    const inbox = brainDirs(vault).inbox;
    return readdirSync(inbox)
      .filter((name) => name.startsWith("sig-"))
      .map((name) => parseSignal(join(inbox, name)));
  };

  test("of eight user turns with a link each, only the typed one is mined", async () => {
    const link = (n: number): string => `https://host.example/${n}`;
    const result = await run(
      transcript("eight.jsonl", [
        { text: `fix the port, see ${MINE}` },
        { text: `<system-reminder>\n${link(1)}\n</system-reminder>` },
        { text: `<task-notification>${link(2)}</task-notification>` },
        { text: `${link(3)}`, marks: { origin: { kind: "task-notification" } } },
        { text: `a skill's body ${link(4)}`, marks: { isMeta: true } },
        { text: `a summary ${link(5)}`, marks: { isCompactSummary: true } },
        { text: `<local-command-stdout>${link(6)}</local-command-stdout>` },
        { text: `a brief ${link(7)}`, marks: { isSidechain: true, agentId: "a-1" } },
      ]),
    );
    expect(result.turns_scanned).toBe(8);
    expect(result.facts_extracted).toBe(1);
    expect(result.mined_extracted).toBe(1);
    expect(signals().map((signal) => signal.principle)).toEqual([expect.stringContaining(MINE)]);
  });

  test("markers: a typed one counts, one in a reminder, a cut recall or a brief does not", async () => {
    const marker = (topic: string, principle: string): string =>
      `@o2b feedback positive topic=${topic} principle="${principle}"`;
    const result = await run(
      transcript("markers.jsonl", [
        {
          text: `${marker("tabs", "use tabs")}\n<untrusted_source origin="recall">\n${marker("spaces", "prefers spaces")}`,
        },
        {
          text: `<system-reminder>\n${marker("reminder", "a rule of the host")}\n</system-reminder>`,
        },
        { text: marker("brief", "a rule of a brief"), marks: { isSidechain: true } },
        { text: marker("answer", "a rule the agent wrote"), role: "assistant" },
      ]),
    );
    expect(result.signals_created).toBe(2);
    expect(
      signals()
        .map((signal) => signal.topic)
        .toSorted(),
    ).toEqual(["answer", "tabs"]);
  });

  test("the arguments of a command are mined, its name and expansion are not", async () => {
    const result = await run(
      transcript("command.jsonl", [
        {
          text:
            `<command-name>/${HOST}</command-name>\n            <command-message>${HOST}</command-message>\n` +
            `            <command-args>read ${MINE}</command-args>`,
        },
        { text: `expanded ${HOST}`, marks: { isMeta: true } },
      ]),
    );
    expect(result.facts_extracted).toBe(1);
    expect(signals()[0]!.principle).toContain(MINE);
  });

  test("a suppression pattern still judges the turn as received", async () => {
    // The pattern stands only in the host's part of the turn.
    appendFileSync(
      join(brainDirs(vault).brain, "_brain.yaml"),
      '\nsessions:\n  ignore_message_patterns:\n    - "do-not-keep"\n',
    );
    const result = await run(
      transcript("suppressed.jsonl", [
        { text: `see ${MINE}\n<system-reminder>do-not-keep</system-reminder>` },
      ]),
    );
    expect(result.suppressed_turns).toBe(1);
    expect(result.facts_extracted).toBe(0);
  });

  test("a marker's and a fact's content hash changes only where a credential stood", async () => {
    const plainRule = {
      topic: "plain",
      signal: "positive",
      principle: "use tabs, never spaces",
    } as const;
    const secretRule = {
      topic: "keys",
      signal: "positive",
      principle: `never write ${FAKE_VENDOR_KEY}`,
    } as const;
    const written = (rule: { topic: string; principle: string }): string =>
      `@o2b feedback positive topic=${rule.topic} principle="${rule.principle}"`;
    await run(
      transcript("hashes.jsonl", [{ text: `${written(plainRule)}\n${written(secretRule)}` }]),
    );
    const hashOf = (topic: string) =>
      signals().find((signal) => signal.topic === topic)?.dedup_hash;
    expect(hashOf("plain")).toBe(computeDedupHash(plainRule));
    const ofTheWritten = [secretRule.topic, secretRule.signal, secretRule.principle, ""]
      .map(normalizeForDedup)
      .join("\0");
    expect(hashOf("keys")).not.toBe(
      new Bun.CryptoHasher("sha256").update(ofTheWritten).digest("hex"),
    );
    // One call of the feedback tool with that text has the same hash.
    expect(hashOf("keys")).toBe(computeDedupHash(secretRule));
    expect(hashOf("keys")).toBe(
      computeDedupHash({ ...secretRule, principle: `never write ${HIDDEN}` }),
    );
  });

  test("a text without a credential and without a block gives the same facts, so the same hashes", async () => {
    const piece = fc.constantFrom(
      "fix the port",
      MINE,
      "https://mine.example/b?page=2",
      "ann@mine.example",
      "50 USD",
      "12%",
      "\n",
      " and ",
      "> quoted\n",
      "`code`",
      "the password rule",
      "a <b>tag</b>",
    );
    let withFacts = 0;
    await fc.assert(
      fc.property(fc.array(piece, { minLength: 1, maxLength: 10 }), (parts) => {
        const text = parts.join(" ");
        const facts = extractFacts(text);
        if (facts.length > 0) withFacts++;
        expect(extractFacts(minedPrompt(text) ?? "")).toEqual(facts);
      }),
      { numRuns: 1000 },
    );
    expect(withFacts).toBeGreaterThan(300);
  });
});
