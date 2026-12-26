/**
 * The checksum a write names (`expectedChecksum`): the write is made only on
 * the note its caller read, up to the last look before the replacement, and
 * every answer holds the checksum of the note as this caller is shown it.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openNotes } from "../../../../src/core/brain/notes/index.ts";
import { WriteBatchError } from "../../../../src/core/paths/index.ts";
import { processDirsEnv } from "../../../../src/core/runtime/index.ts";
import { pageChecksum } from "../../../../src/core/vault.ts";
import { withStepBeforeLock } from "../../../helpers/held-note.ts";
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { pinHome, tempDirs } from "../../../helpers/temp-dir.ts";

const { applyWriteBatch } = await openNotes().batch();
type WriteOperation = Parameters<typeof applyWriteBatch>[1][number];
type ApplyWriteBatchOptions = Parameters<typeof applyWriteBatch>[2];

pinHome("o2b-note-revision-");
const makeTemp = tempDirs();

const NOTE = "Notes/plan.md";
const PAGE = "---\ntitle: Plan\n---\n\nText.\n";
const OLD = pageChecksum("another text");

let vault: string;
let configPath: string;

beforeEach(() => {
  const root = makeTemp("o2b-note-revision-");
  vault = join(root, "vault");
  configPath = join(root, "config.yaml");
  for (const dir of ["Notes", "Brain"]) mkdirSync(join(vault, dir), { recursive: true });
  writeFileSync(configPath, `vault: ${vault}\nagent_name: claude\n`);
  put(PAGE);
});

const abs = (rel: string): string => join(vault, rel);
const put = (text: string, rel = NOTE): void => writeFileSync(abs(rel), text);
const page = (rel = NOTE): string => readFileSync(abs(rel), "utf8");

type Options = Partial<ApplyWriteBatchOptions>;
type Told = { readonly code: string; readonly index: number; readonly details: object };

const batch = (operations: ReadonlyArray<WriteOperation>, more: Options = {}) =>
  applyWriteBatch(vault, operations, {
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    configPath,
    ...more,
  });

const update = (named: string | undefined, body = "Mine."): WriteOperation => ({
  kind: "update_note",
  path: NOTE,
  body,
  expectedChecksum: named,
});
const append = (named: string | undefined): WriteOperation => ({
  kind: "append_note",
  path: NOTE,
  content: "Mine.",
  expectedChecksum: named,
});
const WRITES = [
  ["update", update],
  ["append", append],
] as const;

async function refusalOf(write: () => unknown): Promise<Told> {
  try {
    await write();
  } catch (err) {
    if (err instanceof WriteBatchError) return err;
    throw err;
  }
  throw new Error("the write was not refused");
}

/** A caller that is shown a mark in place of `(…)`. */
const shown = (text: string): string => text.replace(/\(.*?\)/gu, "[hidden]");

for (const [name, write] of WRITES) {
  describe(`${name} with a checksum`, () => {
    test("of the note as it stands is made and returns the next one", () => {
      const [first] = batch([write(pageChecksum(PAGE))]).results;
      expect(page()).toContain("Mine.");
      expect(first).toMatchObject({ checksum: pageChecksum(page()) });
      const next = (first as { checksum: string }).checksum;
      expect(batch([write(next)]).applied).toBe(1);
    });

    test("of an earlier state is refused with the current one", async () => {
      const refusal = await refusalOf(() => batch([write(OLD)]));
      expect(refusal).toMatchObject({
        code: "checksum_mismatch",
        index: 0,
        details: { path: NOTE, checksum: pageChecksum(PAGE) },
      });
      expect(page()).toBe(PAGE);
    });

    test("is refused when the note changes before the last look at it", async () => {
      const theirs = `${PAGE}\nTheirs.\n`;
      const refusal = await refusalOf(() =>
        withStepBeforeLock(
          abs(NOTE),
          () => put(theirs),
          () => batch([write(pageChecksum(PAGE))]),
        ),
      );
      expect(refusal).toMatchObject({
        code: "checksum_mismatch",
        details: { path: NOTE, checksum: pageChecksum(theirs), operations_written: 0 },
      });
      expect(page()).toBe(theirs);
    });

    test("is refused when another writer brought its very text meanwhile", async () => {
      batch([write(undefined)]);
      const result = page();
      put(PAGE);
      const bring = (named: string | undefined) => () =>
        withStepBeforeLock(
          abs(NOTE),
          () => put(result),
          () => batch([write(named)]),
        );
      expect(await refusalOf(bring(pageChecksum(PAGE)))).toMatchObject({
        code: "checksum_mismatch",
        details: { checksum: pageChecksum(result) },
      });
      // Without one there is nothing left to do.
      put(PAGE);
      const { results } = await bring(undefined)();
      expect(results[0]).not.toHaveProperty("write_id");
      expect(results[0]).toMatchObject({ checksum: pageChecksum(result) });
    });

    test("is told when the note is gone, locked or withheld by the last look", async () => {
      const locked = PAGE.replace("title", "locked: true\ntitle");
      let withheld = false;
      const steps: ReadonlyArray<readonly [string, () => void]> = [
        ["target_missing", () => rmSync(abs(NOTE))],
        ["PAGE_LOCKED", () => put(locked)],
        [
          "target_missing",
          () => {
            put("zzsecret");
            withheld = true;
          },
        ],
      ];
      for (const [code, step] of steps) {
        put(PAGE);
        const refusal = await refusalOf(() =>
          withStepBeforeLock(abs(NOTE), step, () =>
            batch([write(pageChecksum(PAGE))], {
              readable: () => true,
              readableNow: () => !withheld,
            }),
          ),
        );
        expect(refusal).toMatchObject({ code, details: { operations_written: 0 } });
        expect(refusal.details).not.toHaveProperty("checksum");
      }
    });

    test("without one the note may be at any state, and a change is told as before", async () => {
      expect(batch([write(undefined)]).applied).toBe(1);
      put(PAGE);
      const refusal = await refusalOf(() =>
        withStepBeforeLock(
          abs(NOTE),
          () => put("Theirs.\n"),
          () => batch([write(undefined)]),
        ),
      );
      expect(refusal.code).toBe("target_changed");
      expect(refusal.details).not.toHaveProperty("checksum");
    });
  });
}

describe("what is told and when", () => {
  test("a write that changes nothing names an old checksum in vain, and the current one is returned", async () => {
    const same = (named: string): WriteOperation => update(named, "Text.");
    expect((await refusalOf(() => batch([same(OLD)]))).code).toBe("checksum_mismatch");
    const [result] = batch([same(pageChecksum(PAGE))]).results;
    expect(result).toMatchObject({ updated: false, checksum: pageChecksum(PAGE) });
  });

  test("a created note returns its checksum", () => {
    const path = "Notes/new.md";
    const [result] = batch([{ kind: "create_note", path, content: "New." }]).results;
    expect(result).toMatchObject({ created: true, checksum: pageChecksum(page(path)) });
  });

  test("one old checksum stops a batch before its first write", async () => {
    put(PAGE, "Notes/first.md");
    const first: WriteOperation = { kind: "append_note", path: "Notes/first.md", content: "x" };
    const refusal = await refusalOf(() => batch([first, append(OLD)]));
    expect(refusal).toMatchObject({ code: "checksum_mismatch", index: 1 });
    expect(page("Notes/first.md")).toBe(PAGE);
  });

  test("a note that changes before the first write of a batch stops the whole batch", async () => {
    put(PAGE, "Notes/first.md");
    const first: WriteOperation = { kind: "append_note", path: "Notes/first.md", content: "x" };
    batch([append(undefined)]);
    // Another text, and the very one this batch would write.
    for (const theirs of ["Theirs.\n", page()]) {
      put(PAGE);
      const refusal = await refusalOf(() =>
        withStepBeforeLock(
          abs("Notes/first.md"),
          () => put(theirs),
          () => batch([first, append(pageChecksum(PAGE))]),
        ),
      );
      expect(refusal).toMatchObject({
        code: "checksum_mismatch",
        index: 1,
        details: { checksum: pageChecksum(theirs), operations_written: 0 },
      });
      expect(page("Notes/first.md")).toBe(PAGE);
    }
  });

  test("the order: missing, locked, checksum, then what the write asks for", async () => {
    const asks = (more: object): WriteOperation => ({
      kind: "update_note",
      path: NOTE,
      frontmatter: { visibility: "x", ...more },
      expectedChecksum: OLD,
    });
    const code = async (readable: boolean): Promise<string> =>
      (await refusalOf(() => batch([asks({})], { readable: () => readable }))).code;
    put(PAGE.replace("title", "locked: true\n- nested line\ntitle"));
    expect(await code(false)).toBe("target_missing");
    expect(await code(true)).toBe("PAGE_LOCKED");
    put(PAGE.replace("title: Plan", "title: Plan\nwords without a field"));
    expect(await code(true)).toBe("checksum_mismatch");
  });

  test("a page its owner locked is neither updated nor appended to", async () => {
    const locked = "---\nlocked: true\n---\n\nText.\n";
    put(locked);
    for (const [, write] of WRITES) {
      const refusal = await refusalOf(() => batch([write(undefined)]));
      expect(refusal).toMatchObject({ code: "PAGE_LOCKED", index: 0, details: { path: NOTE } });
      expect(page()).toBe(locked);
    }
  });
});

describe("a caller that is shown less than the note holds", () => {
  const held = (secret: string): string => `Open text. (${secret})\n`;

  test("gets and names the checksum of what it is shown", () => {
    put(held("zzfirst"));
    const seen = pageChecksum(shown(held("zzfirst")));
    expect(seen).toBe(pageChecksum(shown(held("zzsecond"))));
    const [result] = batch([append(seen)], { shown }).results;
    expect(result).toMatchObject({ checksum: pageChecksum(shown(page())) });
    expect(result).not.toMatchObject({ checksum: pageChecksum(page()) });
    const path = "Notes/new.md";
    const [made] = batch([{ kind: "create_note", path, content: "(zzthird)" }], { shown }).results;
    expect(made).toMatchObject({ checksum: pageChecksum(shown(page(path))) });
  });

  test("a mismatch holds the checksum of the shown text only", async () => {
    put(held("zzfirst"));
    const refusal = await refusalOf(() => batch([append(pageChecksum(page()))], { shown }));
    expect(refusal).toMatchObject({
      code: "checksum_mismatch",
      details: { checksum: pageChecksum(shown(page())) },
    });
    expect(JSON.stringify(refusal.details)).not.toContain(pageChecksum(page()));
  });

  test("a change of the hidden part alone is told as a change, not as a checksum", async () => {
    put(held("zzfirst"));
    const seen = pageChecksum(shown(page()));
    const refusal = await refusalOf(() =>
      withStepBeforeLock(
        abs(NOTE),
        () => put(held("zzsecond")),
        () => batch([append(seen)], { shown }),
      ),
    );
    expect(refusal.code).toBe("target_changed");
    expect(refusal.details).not.toHaveProperty("checksum");
    expect(page()).toBe(held("zzsecond"));
  });

  test("without a fresh answer about its reach no checksum of a changed note is given", async () => {
    const refusal = await refusalOf(() =>
      withStepBeforeLock(
        abs(NOTE),
        () => put("zzsecret"),
        () => batch([append(pageChecksum(PAGE))], { readable: () => true }),
      ),
    );
    expect(refusal.code).toBe("target_changed");
  });

  test("a repeated request is answered without a checksum", () => {
    put(held("zzfirst"));
    const operations: WriteOperation[] = [
      append(pageChecksum(page())),
      { kind: "create_note", path: "Notes/new.md", content: "(zzthird)" },
    ];
    const first = batch(operations, { requestId: "request-1" });
    for (const result of first.results) expect(result).toHaveProperty("checksum");
    const again = batch(operations, { requestId: "request-1", shown });
    expect(again.receipt?.status).toBe("duplicate");
    expect(again.results).toHaveLength(2);
    for (const result of again.results) expect(result).not.toHaveProperty("checksum");
  });
});
