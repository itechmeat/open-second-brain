/**
 * The reference grammar both rules ask through
 * (`src/core/brain/artifact-ref-view.ts`).
 *
 * `visible()` reads a reference that resolves to no artifact on disk as
 * "this row names nothing that could be hidden" and lets the row
 * through. That reading is only true for the spellings the resolver
 * would have FOUND had the artifact existed - so every spelling it
 * cannot resolve is a fail-open, on a rule whose whole posture is
 * fail-closed. These are the spellings.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  type ArtifactRef,
  artifactRefView,
  everyArtifactRefView,
} from "../../../src/core/brain/artifact-ref-view.ts";
import { logEntryArtifactRefs } from "../../../src/core/brain/log.ts";
import type { BrainLogEntry } from "../../../src/core/brain/log.ts";
import { textShown } from "../../../src/core/brain/log-events-at-reach.ts";
import { markdownLinksTo, wikilinksTo } from "../../helpers/note-spellings.ts";

const HIDDEN_ID = "pref-hidden";
const HIDDEN_REL = `Brain/preferences/${HIDDEN_ID}.md`;

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-artifact-ref-"));
  mkdirSync(join(vault, "Brain", "preferences"), { recursive: true });
  writeFileSync(join(vault, HIDDEN_REL), "---\ntopic: hidden\n---\n\nthe rule\n");
});

afterEach(() => rmSync(vault, { recursive: true, force: true }));

/** A view that hides exactly the one page above, and nothing else. */
const hidingView = () => artifactRefView(vault, (rel) => rel !== HIDDEN_REL);

describe("reference spellings the rule must resolve", () => {
  const SPELLINGS: ReadonlyArray<{ readonly ref: string; readonly why: string }> = [
    { ref: HIDDEN_ID, why: "the bare id" },
    { ref: `[[${HIDDEN_ID}]]`, why: "the wikilink form" },
    { ref: HIDDEN_REL, why: "the vault-relative path" },
    { ref: `[[${HIDDEN_REL}]]`, why: "the path as a wikilink" },
    { ref: `[[${HIDDEN_ID}|the rule]]`, why: "an ALIASED wikilink" },
    { ref: `[[${HIDDEN_ID}#Raw]]`, why: "an ANCHORED wikilink" },
    { ref: `[[${HIDDEN_REL}|the rule]]`, why: "an aliased PATH wikilink" },
    { ref: `${HIDDEN_ID}|the rule`, why: "decoration with no brackets left on it" },
  ];

  for (const { ref, why } of SPELLINGS) {
    test(`${why} resolves to the hidden page and is withheld`, () => {
      expect(hidingView().visible(ref), why).toBe(false);
    });
  }

  test("a reference that genuinely names nothing still passes", () => {
    const view = hidingView();
    expect(view.visible("pref-never-existed")).toBe(true);
    expect(view.visible("[[pref-never-existed|alias]]")).toBe(true);
    expect(view.visible(null)).toBe(true);
    expect(view.visible(undefined)).toBe(true);
    expect(view.visible("")).toBe(true);
  });

  test("a row survives only when every reference it names survives", () => {
    const view = hidingView();
    expect(view.row("pref-other", HIDDEN_ID)).toBe(false);
    expect(view.row("pref-other", "pref-another")).toBe(true);
  });
});

describe("the vault path as the caller spelled it", () => {
  // A bare id is resolved to a file under the vault and then handed to the
  // rule as a vault-relative path. The vault a surface was configured with
  // is not always canonical; the relative path must not depend on that.
  const SPELLINGS: ReadonlyArray<{ readonly spell: () => string; readonly why: string }> = [
    { spell: () => `${vault}/`, why: "a trailing separator" },
    { spell: () => join(vault, "Brain") + "/..", why: "a `..` segment" },
    { spell: () => `${vault}/./`, why: "a `.` segment" },
  ];

  for (const { spell, why } of SPELLINGS) {
    test(`a bare id under a vault spelled with ${why} is still withheld`, () => {
      const view = artifactRefView(spell(), (rel) => rel !== HIDDEN_REL);
      expect(view.visible(HIDDEN_ID)).toBe(false);
    });
  }
});

describe("what a log entry offers the rule", () => {
  const entry = (body: Record<string, unknown>): BrainLogEntry =>
    ({
      timestamp: "2026-05-04T00:00:00Z",
      eventType: "apply-evidence",
      body,
    }) as unknown as BrainLogEntry;

  test("a key outside the old four-name list is still offered", () => {
    // `target`, `subject_a`, `successor`, `source_path` and the rest are
    // real writer keys in this tree; the enumeration that omitted them
    // made their rows unconditionally visible.
    for (const key of ["target", "subject_a", "successor", "predecessor", "source_path", "note"]) {
      expect(hidingView().keep([entry({ [key]: HIDDEN_ID })], logEntryArtifactRefs)).toEqual([]);
    }
  });

  test("an ARRAY-valued payload is flattened rather than dropped", () => {
    // `parseLogDay` produces an array whenever a key repeats or uses the
    // indented sub-bullet form, and a `typeof === "string"` test answered
    // `undefined` for exactly those.
    const rows = [entry({ path: ["notes/open.md", HIDDEN_ID] })];
    expect(hidingView().keep(rows, logEntryArtifactRefs)).toEqual([]);
  });

  test("a row naming nothing hidden is kept, so the widening is not blanket-denying", () => {
    const rows = [entry({ path: "notes/open.md", detail: "some prose about a rule" })];
    expect(hidingView().keep(rows, logEntryArtifactRefs)).toEqual(rows);
  });
});

describe("an extensionless vault-page spelling", () => {
  const HIDDEN_PAGE_REL = "Brain/notes/private";
  const OPEN_PAGE_REL = "Brain/notes/open";

  beforeEach(() => {
    mkdirSync(join(vault, "Brain", "notes"), { recursive: true });
    writeFileSync(join(vault, `${HIDDEN_PAGE_REL}.md`), "---\ntopic: hidden\n---\n\nhidden\n");
    writeFileSync(join(vault, `${OPEN_PAGE_REL}.md`), "open page\n");
  });

  /** A view that hides exactly the hidden notes page above. */
  const hidingNotesPage = () => artifactRefView(vault, (rel) => rel !== `${HIDDEN_PAGE_REL}.md`);

  test("resolves to the same target as its .md form and is withheld", () => {
    // A gate that resolved only the .md form failed OPEN for the bare
    // wikilink shape - the conventional Obsidian spelling.
    const view = hidingNotesPage();
    expect(view.visible("[[Brain/notes/private]]")).toBe(false);
    expect(view.visible("Brain/notes/private")).toBe(false);
    expect(view.visible(`[[${HIDDEN_PAGE_REL}.md]]`)).toBe(false);
  });

  test("a readable page stays visible under the extensionless spelling", () => {
    expect(hidingNotesPage().visible("[[Brain/notes/open]]")).toBe(true);
  });

  test("the bare spelling wins when that file exists, as the write side resolves it", () => {
    // One extensionless file beside its .md twin: the bare candidate is
    // the page the reference names - the same first-existing rule the
    // ingest window resolver applies - so hiding one does not hide the
    // other.
    writeFileSync(join(vault, "Brain", "notes", "dual"), "bare twin\n");
    const view = artifactRefView(vault, (rel) => rel !== "Brain/notes/dual");
    expect(view.visible("[[Brain/notes/dual]]")).toBe(false);
    expect(view.visible("[[Brain/notes/dual.md]]")).toBe(true);
  });

  test("a spelling naming no page names nothing here, and stays visible", () => {
    // A convention like `Notes/<slug>-applied` in a log payload is not a
    // page: with neither candidate on disk the reference resolves to
    // nothing and the row keeps today's visibility, instead of inheriting
    // the verdict of the missing `.md` page it used to resolve to. The
    // rule therefore hides that twin too - the verdict the reference must
    // NOT inherit now that it names nothing.
    const view = artifactRefView(
      vault,
      (rel) => rel !== `${HIDDEN_PAGE_REL}.md` && rel !== "Brain/notes/never-written.md",
    );
    expect(view.visible("[[Brain/notes/never-written]]")).toBe(true);
    expect(view.visible("Brain/notes/never-written")).toBe(true);
  });

  test("a bare spelling naming a directory is never judged as a page", () => {
    // The bare candidate must be a regular file: a directory the rule
    // withholds (Brain/inbox, a convention folder) is not a page, and a
    // reference to it keeps today's visibility instead of dropping the
    // rows that carry it.
    mkdirSync(join(vault, "Brain", "notes", "shaped"), { recursive: true });
    const view = artifactRefView(
      vault,
      (rel) => rel !== `${HIDDEN_PAGE_REL}.md` && rel !== "Brain/notes/shaped",
    );
    expect(view.visible("[[Brain/notes/shaped]]")).toBe(true);
    expect(view.visible("Brain/notes/shaped")).toBe(true);
  });

  test("a bare id spelling is never read as a path", () => {
    // Ids keep the artifact-directory resolution: an extensionless id
    // that resolves to no artifact still names nothing.
    expect(hidingView().visible("pref-never-existed")).toBe(true);
  });
});

describe("a reference that leaves the vault", () => {
  test("is hidden without asking the rule, so nothing beside the vault is read", () => {
    const asked: string[] = [];
    const view = artifactRefView(vault, (rel) => {
      asked.push(rel);
      return true;
    });
    expect(view.visible("../outside.md")).toBe(false);
    expect(view.visible("[[../../outside.md]]")).toBe(false);
    expect(view.visible("Notes/../../outside.md")).toBe(false);
    expect(asked).toEqual([]);
    expect(view.visible("notes/inside.md")).toBe(true);
    expect(asked).toEqual(["notes/inside.md"]);
  });
});

describe("absolute and Windows spellings", () => {
  test("an absolute path to the hidden page is judged where it is, and withheld", () => {
    expect(hidingView().visible(join(vault, "Brain", "preferences", `${HIDDEN_ID}.md`))).toBe(
      false,
    );
    expect(hidingView().visible(`[[${join(vault, "Brain", "preferences", HIDDEN_ID)}]]`)).toBe(
      false,
    );
  });

  test("an absolute path outside the vault is hidden without asking the rule", () => {
    const asked: string[] = [];
    const view = artifactRefView(vault, (rel) => {
      asked.push(rel);
      return true;
    });
    expect(view.visible(join(vault, "..", "outside.md"))).toBe(false);
    expect(asked).toEqual([]);
  });

  test.skipIf(process.platform !== "win32")(
    "a backslash path is the path it spells on Windows, not a bare id",
    () => {
      expect(hidingView().visible(`Brain\\preferences\\${HIDDEN_ID}`)).toBe(false);
      expect(hidingView().visible(`Brain\\preferences\\${HIDDEN_ID}.md`)).toBe(false);
    },
  );
});

describe("a link that calls a note by its name", () => {
  const NAMED = [
    "Quarry",
    "Notes/deep/Cavern",
    "Notes/deep/Survey.draft",
    "Notes/Round (one (two (three)))",
    "Notes/ret-ro",
  ];
  const NOTES = [...NAMED.map((path) => `${path}.md`), "Archive/Plan.md"];
  const LINKS = [
    ...NAMED.flatMap((path) => [...wikilinksTo(path), ...markdownLinksTo(path)]),
    // A note at the root of the vault has the name too, and is open.
    "[[Plan]]",
    "[it](Plan.md)",
  ];

  beforeEach(() => {
    mkdirSync(join(vault, "Notes", "deep"), { recursive: true });
    mkdirSync(join(vault, "Archive"));
    for (const rel of [...NOTES, "Plan.md"]) writeFileSync(join(vault, rel), "text\n");
  });

  // A disk that ignores letter case finds a file by the path a link spells.
  const hidden = new Set(NOTES.map((rel) => rel.toLowerCase()));
  const isShown = (rel: string): boolean => !hidden.has(rel.toLowerCase());
  const belowLocal = () => artifactRefView(vault, isShown, () => false, true);

  test("is judged by every note of that name below local reach", () => {
    const view = belowLocal();
    expect(LINKS.filter((link) => view.visible(link))).toEqual([]);
  });

  test("is judged so by a second rule asked beside the reach", () => {
    const reach = artifactRefView(
      vault,
      () => true,
      () => false,
      true,
    );
    const view = everyArtifactRefView(reach, artifactRefView(vault, isShown));
    expect(LINKS.filter((link) => view.visible(link))).toEqual([]);
  });

  test("is judged so by its whole path on this machine", () => {
    const view = belowLocal();
    const path = join(vault, "Notes", "deep", "Cavern");
    const round = `${vault}/Notes/deep/../deep//Cavern.md`;
    const links = [`[it](${path}.md)`, `[it](${path})`, `[[${path}]]`, `[it](${round})`];
    const address = `${pathToFileURL(path).href}.md`;
    const addresses = [
      address,
      address.replace("file:///", "file:/"),
      address.replace("file:///", "file://localhost/"),
    ];
    for (const link of [...links, ...addresses.map((each) => `[it](${each})`)]) {
      expect(view.visible(link), link).toBe(false);
    }
    // Another note has the name too; the path is the one of the open note alone.
    expect(view.visible(`[it](${join(vault, "Plan.md")})`)).toBe(true);
    writeFileSync(join(vault, "Notes", "Quarry.md"), "text\n");
    expect(view.visible(`[it](${join(vault, "Notes", "Quarry.md")})`)).toBe(true);
  });

  test("names nothing hidden when no note has the name, or as a word without brackets", () => {
    const view = belowLocal();
    for (const ref of [
      "[[nowhere]]",
      "[it](nowhere.md)",
      "[[Quarry two]]",
      "[[src/Quarry.ts:12]]",
      "https://example.com/Quarry",
      "Quarry",
      "Plan.md",
    ]) {
      expect(view.visible(ref), ref).toBe(true);
    }
  });

  test("is not looked up at local reach", () => {
    const view = artifactRefView(vault, isShown);
    expect(view.visible("[[Cavern]]")).toBe(true);
    expect(view.visible("[[Notes/deep/Cavern]]")).toBe(false);
  });

  test("is asked about each note of a name once, however many rows give the name", () => {
    for (let at = 0; at < 50; at++) {
      mkdirSync(join(vault, "Many", `d${at}`), { recursive: true });
      writeFileSync(join(vault, "Many", `d${at}`, "index.md"), "text\n");
    }
    const view = belowLocal();
    let asked = 0;
    const visible = (ref: ArtifactRef): boolean => {
      asked += 1;
      return view.visible(ref);
    };
    const counted = Object.freeze({ ...view, visible });
    const joined = everyArtifactRefView(counted);
    const costOf = (read: () => unknown): number => {
      asked = 0;
      read();
      return asked;
    };
    expect(costOf(() => joined.visible("[[index#1]]"))).toBeGreaterThan(50);
    expect(costOf(() => joined.visible("[[index#2]]"))).toBeLessThan(10);
    expect(costOf(() => textShown(counted, "row 1 on [it](index.md)"))).toBeGreaterThan(50);
    expect(costOf(() => textShown(counted, "row 2 on [it](index.md)"))).toBeLessThan(10);
    expect(costOf(() => textShown(counted, "[[index#3]]"))).toBeLessThan(10);
  });

  test("the lines after the id of a rule leave it the rule of its time for an owner here too", () => {
    const page = (rel: string, head: string): void => {
      mkdirSync(join(vault, rel, ".."), { recursive: true });
      writeFileSync(join(vault, rel), `---\n${head}\n---\n\ntext\n`);
    };
    page(
      "Brain/retired/ret-tea.md",
      "id: ret-tea\ncreated_at: 2026-01-01T00:00:00Z\nretired_at: 2026-04-01T00:00:00Z\naliases: [pref-tea]",
    );
    page("Brain/preferences/pref-tea.md", "id: pref-tea\ncreated_at: 2026-04-10T00:00:00Z");
    const view = artifactRefView(vault, (rel) => rel !== "Brain/preferences/pref-tea.md");
    for (const link of ["[[pref-tea]]", "[[pref-tea:12]]", "[[pref-tea:12|a label]]"]) {
      expect(textShown(view, link, "2026-03-01T00:00:00Z"), link).toBe(true);
      expect(textShown(view, link, "2026-05-01T00:00:00Z"), link).toBe(false);
    }
  });

  test("a link of any length is read in time that grows with it", () => {
    const view = belowLocal();
    const started = performance.now();
    for (const unit of ["](", "((", "^", ' "', "./", ":1", "%41", "[["]) {
      view.visible(`[it](${unit.repeat(50_000)})`);
      view.visible(`[[${unit.repeat(50_000)}]]`);
    }
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});
