import { test, expect, beforeEach, afterEach, spyOn } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseFrontmatter, writeFrontmatter } from "../../../../src/core/vault.ts";
import * as vaultModule from "../../../../src/core/vault.ts";
import { readLogDay } from "../../../../src/core/brain/log-jsonl.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../../../src/core/paths/index.ts";
import { isValidAt } from "../../../../src/core/paths/index.ts";
import {
  TemporalReplaceError,
  temporalReplace,
} from "../../../../src/core/rules/lifecycle/temporal-replace.ts";
import { holdNote } from "../../../helpers/held-note.ts";
import { LIFECYCLE_HOST } from "../../../helpers/lifecycle-host.ts";

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-temporal-"));
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function writeFact(slug: string, meta: Record<string, string> = {}): string {
  const rel = join("Brain", "preferences", `pref-${slug}.md`);
  writeFrontmatter(
    join(vault, rel),
    {
      kind: "brain-preference",
      id: `pref-${slug}`,
      _status: "confirmed",
      topic: slug,
      principle: `fact ${slug}`,
      tags: ["brain"],
      created_at: "2026-01-01T00:00:00Z",
      unconfirmed_until: "2026-02-01T00:00:00Z",
      ...meta,
    },
    "Prose.",
  );
  return rel;
}

const AT = "2026-07-18T12:00:00Z";

test("temporalReplace changes no page in a key folder, named or reached through a link", () => {
  const succ = writeFact("new");
  const before = readFileSync(join(vault, succ), "utf8");
  mkdirSync(join(vault, ".ssh"));
  mkdirSync(join(vault, "notes"));
  symlinkSync(join(vault, ".ssh"), join(vault, "notes", "keys"), "junction");
  writeFileSync(join(vault, ".ssh", "a.md"), "# A\n");

  for (const predecessor of [".ssh/a.md", "notes/keys/a.md"]) {
    expect(() =>
      temporalReplace({
        host: LIFECYCLE_HOST,
        vault,
        predecessor,
        successor: succ,
        at: AT,
        agent: "t",
      }),
    ).toThrow(`${predecessor} lies in a version control or key folder`);
  }
  expect(readFileSync(join(vault, ".ssh", "a.md"), "utf8")).toBe("# A\n");
  expect(readFileSync(join(vault, succ), "utf8")).toBe(before);
});

test("temporalReplace closes the predecessor and opens the successor at one shared instant", () => {
  const pred = writeFact("old");
  const succ = writeFact("new");

  const res = temporalReplace({
    host: LIFECYCLE_HOST,
    vault,
    predecessor: pred,
    successor: succ,
    at: AT,
    agent: "t",
  });

  expect(res.at).toBe(AT);
  const [predMeta] = parseFrontmatter(join(vault, pred));
  const [succMeta] = parseFrontmatter(join(vault, succ));
  expect(predMeta["valid_until"]).toBe(AT);
  expect(predMeta["superseded_by"]).toBe("[[pref-new]]");
  expect(succMeta["valid_from"]).toBe(AT);
});

test("both pages keep their comments, nested values and block text", () => {
  mkdirSync(join(vault, "Notes"), { recursive: true });
  const block = "# mine\nplace:\n  city: Lyon\nnote: |\n  one\n";
  for (const name of ["old", "new"]) {
    writeFileSync(join(vault, "Notes", `${name}.md`), `---\n${block}---\nText.\n`);
  }
  temporalReplace({
    host: LIFECYCLE_HOST,
    vault,
    predecessor: "Notes/old.md",
    successor: "Notes/new.md",
    at: AT,
    agent: "t",
  });
  for (const name of ["old", "new"]) {
    const text = readFileSync(join(vault, "Notes", `${name}.md`), "utf8");
    expect(text.startsWith(`---\n${block}valid_`)).toBe(true);
    expect(text.endsWith("---\nText.\n")).toBe(true);
  }
});

test("the interval is half-open: at the shared instant only the successor is valid", () => {
  const pred = writeFact("p", { valid_from: "2026-01-01T00:00:00Z" });
  const succ = writeFact("s");
  temporalReplace({ host: LIFECYCLE_HOST, vault, predecessor: pred, successor: succ, at: AT });

  const [predMeta] = parseFrontmatter(join(vault, pred));
  const [succMeta] = parseFrontmatter(join(vault, succ));
  const tMs = Date.parse(AT);

  // Just before T: predecessor valid, successor not.
  expect(isValidAt(predMeta, tMs - 1)).toBe(true);
  expect(isValidAt(succMeta, tMs - 1)).toBe(false);
  // Exactly at T (half-open [from, until)): successor valid, predecessor not.
  expect(isValidAt(predMeta, tMs)).toBe(false);
  expect(isValidAt(succMeta, tMs)).toBe(true);
});

test("point-in-time evaluation of the pair has no gap and no overlap (property)", () => {
  const pred = writeFact("p", { valid_from: "2026-01-01T00:00:00Z" });
  const succ = writeFact("s", { valid_until: "2027-01-01T00:00:00Z" });
  temporalReplace({ host: LIFECYCLE_HOST, vault, predecessor: pred, successor: succ, at: AT });

  const [predMeta] = parseFrontmatter(join(vault, pred));
  const [succMeta] = parseFrontmatter(join(vault, succ));

  const spanStart = Date.parse("2026-01-01T00:00:00Z");
  const spanEnd = Date.parse("2027-01-01T00:00:00Z");
  const step = Math.floor((spanEnd - spanStart) / 4000);
  for (let t = spanStart; t < spanEnd; t += step) {
    const p = isValidAt(predMeta, t);
    const s = isValidAt(succMeta, t);
    // Exactly one is valid across the whole span: no gap, no overlap.
    expect(p !== s).toBe(true);
  }
  // The shared boundary specifically.
  const tMs = Date.parse(AT);
  expect(isValidAt(predMeta, tMs - 1) && !isValidAt(succMeta, tMs - 1)).toBe(true);
  expect(!isValidAt(predMeta, tMs) && isValidAt(succMeta, tMs)).toBe(true);
});

test("date-only facts keep whole-day semantics", () => {
  const pred = writeFact("p", { valid_from: "2026-01-01" });
  const succ = writeFact("s");
  const res = temporalReplace({
    host: LIFECYCLE_HOST,
    vault,
    predecessor: pred,
    successor: succ,
    at: "2026-07-18",
  });

  expect(res.at).toBe("2026-07-18");
  const [predMeta] = parseFrontmatter(join(vault, pred));
  const [succMeta] = parseFrontmatter(join(vault, succ));
  expect(predMeta["valid_until"]).toBe("2026-07-18");
  expect(succMeta["valid_from"]).toBe("2026-07-18");

  // Any instant on 2026-07-17 -> predecessor; any instant on/after
  // 2026-07-18 00:00 -> successor.
  expect(isValidAt(predMeta, Date.parse("2026-07-17T23:59:59Z"))).toBe(true);
  expect(isValidAt(succMeta, Date.parse("2026-07-17T23:59:59Z"))).toBe(false);
  expect(isValidAt(predMeta, Date.parse("2026-07-18T00:00:00Z"))).toBe(false);
  expect(isValidAt(succMeta, Date.parse("2026-07-18T09:00:00Z"))).toBe(true);
});

test("temporalReplace logs a temporal-replace event", () => {
  const pred = writeFact("old");
  const succ = writeFact("new");
  const res = temporalReplace({
    host: LIFECYCLE_HOST,
    vault,
    predecessor: pred,
    successor: succ,
    at: AT,
  });

  // The event lands under the UTC day of the wall-clock write instant
  // (result.loggedAt), NOT the belief instant `at`. Deriving the log day
  // from the result keeps this test green on any wall-clock date.
  const logDay = res.loggedAt.slice(0, 10);
  const { entries } = readLogDay(vault, logDay);
  const events = entries.filter((e) => e.eventType === BRAIN_LOG_EVENT_KIND.temporalReplace);
  expect(events.length).toBe(1);
  expect(events[0]!.body["at"]).toBe(AT);
});

test("both files are written or neither: a bad successor path leaves the predecessor untouched", () => {
  const pred = writeFact("old");
  const before = readFileSync(join(vault, pred), "utf8");

  expect(() =>
    temporalReplace({
      host: LIFECYCLE_HOST,
      vault,
      predecessor: pred,
      successor: "Brain/preferences/pref-missing.md",
      at: AT,
    }),
  ).toThrow(TemporalReplaceError);

  const after = readFileSync(join(vault, pred), "utf8");
  expect(after).toBe(before);
});

test("temporalReplace rejects replacing a fact with itself", () => {
  const pred = writeFact("self");
  expect(() =>
    temporalReplace({ host: LIFECYCLE_HOST, vault, predecessor: pred, successor: pred, at: AT }),
  ).toThrow(TemporalReplaceError);
});

test("isValidAt treats absent bounds as unbounded on that side", () => {
  expect(isValidAt({}, Date.now())).toBe(true);
  expect(
    isValidAt({ valid_from: "2026-01-01T00:00:00Z" }, Date.parse("2025-01-01T00:00:00Z")),
  ).toBe(false);
  expect(
    isValidAt({ valid_until: "2026-01-01T00:00:00Z" }, Date.parse("2027-01-01T00:00:00Z")),
  ).toBe(false);
});

test("a successor that cannot be changed safely leaves the predecessor untouched", () => {
  const pred = join(vault, writeFact("old"));
  const succ = join(vault, writeFact("new"));
  writeFileSync(succ, Buffer.concat([readFileSync(succ), Buffer.from([0xe9, 0x0a])]));
  const before = statSync(pred, { bigint: true });
  expect(() =>
    temporalReplace({
      host: LIFECYCLE_HOST,
      vault,
      predecessor: "Brain/preferences/pref-old.md",
      successor: "Brain/preferences/pref-new.md",
      at: AT,
      agent: "t",
    }),
  ).toThrow(/: Brain\/preferences\/pref-new\.md was left as it is: .*not valid UTF-8/);
  // Not written and rolled back: the file itself is the same one.
  const { ino, mtimeNs } = statSync(pred, { bigint: true });
  expect([ino, mtimeNs]).toEqual([before.ino, before.mtimeNs]);
});

/** Fail the write of `succ` after running `before`; other pages write for real. */
function failSuccessorWrite(succ: string, before: () => void = () => {}) {
  const real = vaultModule.writeEditedPage;
  const refused = realpathSync(succ);
  return spyOn(vaultModule, "writeEditedPage").mockImplementation(((path, raw, next) => {
    if (realpathSync(path) === refused) {
      before();
      throw new vaultModule.FrontmatterEditError("successor refused");
    }
    return real(path, raw, next);
  }) as typeof real);
}

test("a failed successor write rolls the predecessor back to its captured bytes", () => {
  const pred = join(vault, writeFact("old"));
  const succ = join(vault, writeFact("new"));
  const predBefore = readFileSync(pred, "utf8");
  const succBefore = readFileSync(succ, "utf8");
  const spy = failSuccessorWrite(succ);
  try {
    expect(() =>
      temporalReplace({
        host: LIFECYCLE_HOST,
        vault,
        predecessor: "Brain/preferences/pref-old.md",
        successor: "Brain/preferences/pref-new.md",
        at: AT,
        agent: "t",
      }),
    ).toThrow(/failed to write the fact pair/);
  } finally {
    spy.mockRestore();
  }
  expect(readFileSync(pred, "utf8")).toBe(predBefore);
  expect(readFileSync(succ, "utf8")).toBe(succBefore);
});

test("rollback keeps a predecessor edited again after its write and reports the conflict", () => {
  const pred = join(vault, writeFact("old"));
  const succ = join(vault, writeFact("new"));
  const succBefore = readFileSync(succ, "utf8");
  const edited = "# newer edit\n";
  const spy = failSuccessorWrite(succ, () => writeFileSync(pred, edited));
  try {
    expect(() =>
      temporalReplace({
        host: LIFECYCLE_HOST,
        vault,
        predecessor: "Brain/preferences/pref-old.md",
        successor: "Brain/preferences/pref-new.md",
        at: AT,
        agent: "t",
      }),
    ).toThrow(/rollback of Brain\/preferences\/pref-old\.md was skipped because it changed again/);
  } finally {
    spy.mockRestore();
  }
  expect(readFileSync(pred, "utf8")).toBe(edited);
  expect(readFileSync(succ, "utf8")).toBe(succBefore);
});

test("rollback leaves a predecessor another writer holds and names it", () => {
  const pred = join(vault, writeFact("old"));
  const succ = join(vault, writeFact("new"));
  let letGo = (): void => {};
  let held = "";
  const spy = failSuccessorWrite(succ, () => {
    held = readFileSync(pred, "utf8");
    letGo = holdNote(pred);
  });
  try {
    expect(() =>
      temporalReplace({
        host: LIFECYCLE_HOST,
        vault,
        predecessor: "Brain/preferences/pref-old.md",
        successor: "Brain/preferences/pref-new.md",
        at: AT,
        agent: "t",
      }),
    ).toThrow(/rollback failed for .*pref-old\.md: .*another writer on this machine holds it/);
  } finally {
    letGo();
    spy.mockRestore();
  }
  expect(readFileSync(pred, "utf8")).toBe(held);
});
