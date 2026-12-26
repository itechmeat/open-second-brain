/**
 * What of a request leaves the transcript (change board-observed-work, the
 * law of its privacy): over generated requests, nothing of a private region
 * and nothing of a line with a secret is in any file the group writes, no
 * word of the request is in the device record, and nothing at all is written
 * without the private partition or with `board.capture` off.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import * as fc from "fast-check";

import { fakeCredential } from "../../helpers/fake-credentials.ts";
import { withoutDiskSync } from "../../helpers/without-disk-sync.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { cards } from "./fixtures/capture.ts";
import {
  Clock,
  deviceRecords,
  MemoryGit,
  observedContext,
  Session,
  setBoardCapture,
} from "./fixtures/observed-session.ts";

// Every generated case writes a store; what is asked here does not depend on a flush.
let putBack = (): void => {};
beforeAll(() => {
  putBack = withoutDiskSync();
});
afterAll(() => putBack());

/** Marks that no other text holds: of a shown word, of a private word, of a secret. */
const WORD = "zqword";
const PRIVATE = "zqpriv";
const SECRET = "zqsecr";
const CODE = "483920";
/** What no file beside the transcript may hold. */
const HIDDEN = new RegExp(`${PRIVATE}|${SECRET}|${CODE}`);

type Piece =
  | { readonly kind: "words"; readonly count: number }
  | { readonly kind: "private"; readonly lines: number; readonly nested: boolean }
  | { readonly kind: "secret"; readonly form: number }
  | { readonly kind: "host" }
  | { readonly kind: "line" };

const SECRET_FORMS: ReadonlyArray<(value: string) => string> = [
  (value) => `password: ${value}`,
  (value) => `password=${value}`,
  (value) => `Authorization: Bearer ${value}`,
  (value) => `https://user:${value}@host.example/x`,
  (value) => `https://app.example/login?token=${value}`,
  // The code stands on the line behind its label.
  () => `Your verification code is\n${CODE}`,
];

const piece: fc.Arbitrary<Piece> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("words" as const),
      count: fc.integer({ min: 1, max: 4 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("private" as const),
      lines: fc.integer({ min: 1, max: 2 }),
      nested: fc.boolean(),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant("secret" as const),
      form: fc.nat({ max: SECRET_FORMS.length - 1 }),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ kind: "host" as const }) },
  { weight: 3, arbitrary: fc.constant({ kind: "line" as const }) },
);

/** The text of a request, with its private regions or with nothing in their place. */
function requestOf(pieces: ReadonlyArray<Piece>, withRegions: boolean): string {
  let n = 0;
  const next = (mark: string): string => `${mark}${++n}`;
  const texts = pieces.map((p): string => {
    switch (p.kind) {
      case "words":
        return Array.from({ length: p.count }, () => next(WORD)).join(" ");
      case "line":
        return "\n";
      case "host":
        // A host's block begins its line; a tag inside a line is the person's own.
        return `\n<system-reminder>\n${next(PRIVATE)}\n</system-reminder>\n`;
      case "secret":
        return SECRET_FORMS[p.form]!(fakeCredential(next(SECRET), "Qx81Lm42Zt07"));
      case "private": {
        const inner = Array.from({ length: p.lines }, () => `${next(PRIVATE)} and more`).join("\n");
        const region = p.nested ? `<private>${inner}</private> ${next(PRIVATE)}` : inner;
        return withRegions ? `<private>${region}</private>` : "";
      }
    }
  });
  return texts.join(" ");
}

/** Every file the run left beside the transcripts, by its text. */
function written(env: StoreEnv): string[] {
  return readdirSync(env.parent, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => relative(env.parent, path).split(sep)[0] !== "transcripts")
    .map((path) => readFileSync(path, "utf8"));
}

type Mode = "held" | "no-partition" | "capture-off";

/** One session that asks, edits and, with `subject`, commits; what it left. */
async function run(text: string, mode: Mode, subject: string | null) {
  const env = makeStoreEnv("o2b-observed-privacy-", {
    legacyTree: false,
    ...(mode === "no-partition" ? { partitions: ["shared"] as const } : {}),
  });
  try {
    if (mode === "capture-off") await setBoardCapture(env, "off");
    const clock = new Clock();
    const git = new MemoryGit(env);
    const session = new Session(env, clock, "s-1", git.top);
    const host = { ...observedContext(clock).host, git };
    session.ask(text);
    const failed = [...(await session.event("prompt", { host })).failed];
    session.call("Edit", { file_path: git.path("a.ts") }, "ok", () => git.dirty.add("a.ts"));
    if (subject !== null) {
      git.dirty.clear();
      const at = clock.tick();
      git.commits.push({ subject, authorMs: at, committerMs: at, paths: ["a.ts"] });
    }
    failed.push(...(await session.event("end", { host })).failed);
    const made = mode === "no-partition" ? [] : cards();
    return {
      failed,
      titles: made.map((card) => card.title),
      columns: made.map((card) => card.column),
      records: deviceRecords(env),
      files: written(env),
    };
  } finally {
    env.cleanup();
  }
}

test("no private region and no secret in any file, no word of the request in the device record", async () => {
  const seen = {
    privatePart: 0,
    secretPart: 0,
    cardWithoutPrivatePart: 0,
    noCard: 0,
    done: 0,
    noPartition: 0,
    captureOff: 0,
  };
  await fc.assert(
    fc.asyncProperty(
      fc.array(piece, { minLength: 1, maxLength: 8 }),
      fc.constantFrom<Mode>("held", "held", "held", "held", "no-partition", "capture-off"),
      fc.constantFrom(
        null,
        "fix: the port",
        `fix: password=${SECRET}Qx81 of <private>${PRIVATE}</private>`,
      ),
      async (pieces, mode, subject) => {
        const text = requestOf(pieces, true);
        const left = await run(text, mode, subject);
        expect(left.failed).toEqual([]);
        for (const file of left.files) expect(file).not.toMatch(HIDDEN);
        for (const record of left.records) expect(record).not.toContain(WORD);
        if (mode !== "held") {
          expect([left.records, left.titles]).toEqual([[], []]);
          for (const file of left.files) expect(file).not.toContain(WORD);
          seen[mode === "capture-off" ? "captureOff" : "noPartition"]++;
          return;
        }
        expect(left.records).toHaveLength(1);
        const regions = pieces.some((p) => p.kind === "private");
        const secrets = pieces.some((p) => p.kind === "secret");
        if (regions) seen.privatePart++;
        if (secrets) seen.secretPart++;
        if (left.titles.length === 0) seen.noCard++;
        if (left.columns[0] === "done") seen.done++;
        if (regions && !secrets && left.titles.length === 1) {
          // The title is the one the request has without its private part.
          const bare = await run(requestOf(pieces, false), mode, subject);
          expect(titleWords(left.titles)).toEqual(titleWords(bare.titles));
          seen.cardWithoutPrivatePart++;
        }
      },
    ),
    { numRuns: 300, seed: 20261225 },
  );
  for (const [name, count] of Object.entries(seen)) {
    expect([name, count >= 10]).toEqual([name, true]);
  }
}, 120_000);

/** The title without the numbers of its words: a region that is not there counts none. */
const titleWords = (titles: ReadonlyArray<string>): string[] =>
  titles.map((title) => title.replace(/\d+/g, ""));
