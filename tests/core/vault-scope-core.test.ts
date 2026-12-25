/**
 * The fixed core of the vault scope: the folders of version control and of
 * keys, which no setting brings into a walk, and links judged by the place
 * they lead to. Both walkers are held to it, the one that feeds the search
 * index and the one that counts for `o2b vault status`.
 *
 * The property compares both walks with a walk over a tree in memory. That
 * walk decides by the matcher itself for every path outside the core, and by
 * the literal lists below for the core, so it knows nothing of the code that
 * adds the core to the scope.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as fc from "fast-check";

import {
  openPolicy,
  type VaultPathRule,
  type VaultScopeRules,
} from "../../src/core/brain/policy/index.ts";
import { defaultConfigPath } from "../../src/core/config.ts";
import { inCoreFolder } from "../../src/core/fs/index.ts";
import { EXCLUDED_DIRS } from "../../src/core/vault.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { makeConfig } from "../helpers/search-fixtures.ts";
import { walkedPages } from "../helpers/search-ports.ts";

const {
  admitToIndex,
  inspectPathAt,
  matchScope,
  mayDescend,
  resolveVaultScopeAt,
  walkVaultScopePaths,
} = await openPolicy({ vault: null, configPath: "unused" }).groups("scope");

// The property writes some hundred small trees; a slow disk takes its time.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/** The core as the specification lists it, never read from the code under test. */
const CORE = [
  ".open-second-brain-store",
  ".git",
  ".hg",
  ".svn",
  ".jj",
  ".ssh",
  ".aws",
  ".azure",
  ".gnupg",
  ".kube",
  ".docker",
  ".password-store",
];
/** Two of the folders held back from the index, by their place in the vault. */
const HELD_BACK = ["Brain/pending", "Brain/state"];

let vault: string;

beforeEach(() => {
  vault = freshVault();
});
afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

function freshVault(): string {
  const made = mkdtempSync(join(tmpdir(), "o2b-core-"));
  mkdirSync(join(made, "Brain"));
  return made;
}

const at = (rel: string, root = vault): string => join(root, ...rel.split("/"));

function page(rel: string, root = vault): void {
  mkdirSync(dirname(at(rel, root)), { recursive: true });
  writeFileSync(at(rel, root), "x\n");
}

/** A link to a folder is a junction on Windows, which needs no privilege. */
function link(rel: string, target: string, kind: "folder" | "page", root = vault): void {
  mkdirSync(dirname(at(rel, root)), { recursive: true });
  symlinkSync(at(target, root), at(rel, root), kind === "folder" ? "junction" : "file");
}

const listOf = (key: string, entries: ReadonlyArray<string>): string =>
  `  ${key}:\n${entries.map((entry) => `    - ${JSON.stringify(entry)}\n`).join("")}`;

/** Write what a user writes: `null` leaves a list out, `[]` declares it empty. */
function settings(
  ignore: ReadonlyArray<string> | null,
  include: ReadonlyArray<string> | null = null,
  root = vault,
): void {
  const lists =
    (ignore === null ? "" : listOf("ignore_paths", ignore)) +
    (include === null ? "" : listOf("include_paths", include));
  writeFileSync(
    join(root, "Brain", "_brain.yaml"),
    `schema_version: 1\n${lists === "" ? "" : `vault:\n${lists}`}`,
  );
}

const scopeOf = (root = vault) => resolveVaultScopeAt(root, defaultConfigPath());

/** The pages the search index would take, sorted. */
function indexed(root = vault): string[] {
  const config = {
    ...makeConfig({ vault: root, dbPath: join(root, "x.sqlite") }),
    scopeRules: scopeOf(root).rules,
  };
  return walkedPages(config);
}

/** The pages `o2b vault status` counts, sorted. */
const counted = (root = vault): string[] =>
  walkVaultScopePaths(root, scopeOf(root))
    .filter((rel) => rel.endsWith(".md"))
    .toSorted();

/** Both walkers give the same pages. */
function expectWalked(pages: ReadonlyArray<string>): void {
  expect(indexed()).toEqual([...pages]);
  expect(counted()).toEqual([...pages]);
}

describe("the list", () => {
  test("is part of what the page lists of the vault leave out", () => {
    expect(CORE.filter((name) => !(EXCLUDED_DIRS as ReadonlyArray<string>).includes(name))).toEqual(
      [],
    );
  });

  test("follows the user's own list in its order, each name once as the matcher reads it", () => {
    settings(["Drafts", ".git/", "./.ssh"]);
    expect(scopeOf().ignorePaths).toEqual([
      "Drafts",
      ".git",
      ".ssh",
      ...CORE.filter((name) => name !== ".git" && name !== ".ssh"),
    ]);
  });

  test("a path entry below a core folder does not stand for the folder", () => {
    settings([".git/hooks", ".SSH"]);
    const { ignorePaths } = scopeOf();
    expect(ignorePaths).toContain(".git");
    expect(ignorePaths).toContain(".ssh");
  });

  test("stands under the defaults too", () => {
    const { ignorePaths } = scopeOf();
    expect(ignorePaths).toContain("node_modules");
    expect(CORE.filter((name) => !ignorePaths.includes(name))).toEqual([]);
  });
});

describe("the admission to the index", () => {
  test("refuses every name of the core at any depth and in any case, and names the rule", () => {
    for (const name of CORE.filter((each) => each !== ".open-second-brain-store")) {
      for (const rel of [name, `${name}/a.md`, `deep/${name}/a.md`, `${name.toUpperCase()}/a.md`]) {
        expect([rel, admitToIndex(rel)]).toEqual([rel, { admit: false, reason: "fixed-core" }]);
      }
    }
  });

  test("refuses a name Windows reads as one of the core", () => {
    for (const rel of [".ssh./a.md", ".git /a.md", "deep/.SSH. ./a.md"]) {
      expect([rel, admitToIndex(rel).reason]).toEqual([rel, "fixed-core"]);
      expect([rel, inCoreFolder(rel)]).toEqual([rel, true]);
    }
  });

  test("refuses a name that folds onto one of the core only through its capitals", () => {
    const rel = ".\u017fsh/a.md";
    expect(admitToIndex(rel).reason).toBe("fixed-core");
    expect(inCoreFolder(rel)).toBe(true);
  });

  test("admits names that only look alike", () => {
    for (const rel of [".sshd/a.md", "ssh/a.md", ".git.md", "a.git/a.md", ".github/a.md", ""]) {
      expect([rel, admitToIndex(rel).admit]).toEqual([rel, true]);
    }
  });
});

describe("a walk", () => {
  test("leaves the core out with the default settings", () => {
    page("deep/.ssh/notes.md");
    page(".hg/notes.md");
    page("keep.md");
    expectWalked(["keep.md"]);
  });

  test("an empty list of the user gives up the defaults, never the core", () => {
    settings([]);
    page(".git/notes.md");
    page(".ssh/notes.md");
    page("node_modules/notes.md");
    expectWalked(["node_modules/notes.md"]);
  });

  test("no allowlist brings a folder of the core back", () => {
    settings(null, [".ssh", "Notes"]);
    page(".ssh/notes.md");
    page("Notes/a.md");
    page("other.md");
    expectWalked(["Notes/a.md"]);
  });

  test("another case of the name is the same folder", () => {
    settings([]);
    page(".SSH/notes.md");
    page("deep/.Git/notes.md");
    expectWalked([]);
  });

  test("a link to a key folder is not followed, whatever its name", () => {
    page(".ssh/notes.md");
    page(".ssh/below/more.md");
    link("keys", ".ssh", "folder");
    link("also", ".ssh/below", "folder");
    link("one.md", ".ssh/notes.md", "page");
    expectWalked([]);
  });

  test("a chain of links is judged by its end", () => {
    page(".ssh/notes.md");
    page("Notes/a.md");
    link("b", ".ssh", "folder");
    link("a", "b", "folder");
    link("first.md", "Notes/a.md", "page");
    link("second.md", "first.md", "page");
    expectWalked(["Notes/a.md", "first.md", "second.md"]);
  });

  test("a link into notes that wait for approval is not followed", () => {
    page("Brain/pending/draft.md");
    page("Brain/pending/notes/more.md");
    link("waiting", "Brain/pending", "folder");
    link("deeper", "Brain/pending/notes", "folder");
    link("draft.md", "Brain/pending/draft.md", "page");
    expectWalked([]);
  });

  test("below a followed link the core and the held-back folders stay out", () => {
    page("Zone/.ssh/notes.md");
    page("Zone/plain.md");
    page("Brain/pending/draft.md");
    page("Brain/active.md");
    link("A", "Zone", "folder");
    link("B", "Brain", "folder");
    // The links sort first, so the folders themselves are seen when met.
    expectWalked(["A/plain.md", "B/active.md"]);
  });

  test("an ordinary link is followed as before, also into a folder the user ignores", () => {
    settings(["Archive"]);
    page("Projects/2027/plan.md");
    page("Archive/old.md");
    link("Current", "Projects/2027", "folder");
    link("Kept", "Archive", "folder");
    expectWalked(["Current/plan.md", "Kept/old.md"]);
  });

  test("a refused link is reported by its own name, without a rule", async () => {
    page(".ssh/notes.md");
    link("keys", ".ssh", "folder");
    link("one.md", ".ssh/notes.md", "page");
    const policy = await openPolicy({ vault, configPath: defaultConfigPath() }).groups("scope");
    const { excludedDirs, excludedFiles } = policy.walkVaultScope(policy.resolveVaultScope());
    expect(excludedDirs).toContainEqual({ relPath: "keys", rule: null, reason: "not-admitted" });
    expect(excludedFiles).toEqual([{ relPath: "one.md", rule: null, reason: "not-admitted" }]);
  });
});

describe("the question about one path", () => {
  test("names the rule for a folder of the core, whatever the user's list says", () => {
    settings([]);
    const asked = inspectPathAt(".ssh/x.md", scopeOf(), vault);
    expect(asked).toMatchObject({
      excluded: true,
      reason: "ignored",
      rule: { raw: ".ssh", kind: "name" },
      matchedAt: ".ssh",
      indexAdmitted: false,
      admissionReason: "fixed-core",
    });
  });

  test("says that a page behind a link into the core is not indexed, there or not", () => {
    page(".ssh/notes.md");
    page("Notes/a.md");
    link("keys", ".ssh", "folder");
    link("Current", "Notes", "folder");
    for (const rel of ["keys/notes.md", "keys/new.md", "keys/new/deep.md", ".SSH/new.md"]) {
      expect(inspectPathAt(rel, scopeOf(), vault)).toMatchObject({
        excluded: false,
        indexAdmitted: false,
        admissionReason: "fixed-core",
      });
    }
    expect(inspectPathAt("Current/a.md", scopeOf(), vault).indexAdmitted).toBe(true);
  });
});

test("the question about one path says that a page behind a link out of the vault is not indexed", () => {
  const outside = mkdtempSync(join(tmpdir(), "o2b-core-outside-"));
  try {
    writeFileSync(join(outside, "a.md"), "x\n");
    symlinkSync(outside, join(vault, "out"), "junction");
    page("Notes/a.md");
    expectWalked(["Notes/a.md"]);
    expect(inspectPathAt("out/a.md", scopeOf(), vault)).toMatchObject({
      indexAdmitted: false,
      admissionReason: "no-place-in-vault",
    });
    expect(inspectPathAt("Notes/new.md", scopeOf(), vault).indexAdmitted).toBe(true);
    expect(inspectPathAt("", scopeOf(), vault).indexAdmitted).toBe(true);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

// ----- the property ----------------------------------------------------------

type Entry =
  | { readonly kind: "page" }
  | { readonly kind: "folder"; readonly held: Map<string, Entry>; readonly place: string }
  | { readonly kind: "link"; readonly to: string };
type Folder = Extract<Entry, { kind: "folder" }>;

const NAMES = ["a", "b", "Notes", ".ssh", ".SSH", ".git", ".jj", "node_modules", ".obsidian"];
const LINK_NAMES = ["0link", "keys", "zlink"];
const RULES = ["a", "b/", "a/b", "Notes", "./.git", ".SSH", "node_modules", ".obsidian", "a/a.md"];
const ALLOWED = ["Notes", "a", ".ssh", "a/b", ".git/a", "keys"];

const folderPath = fc.array(
  fc.oneof(
    { weight: 5, arbitrary: fc.constantFrom(...NAMES) },
    { weight: 1, arbitrary: fc.constantFrom("Brain", "pending", "state") },
  ),
  { maxLength: 3 },
);
const tree = fc.record({
  pages: fc.array(fc.tuple(folderPath, fc.constantFrom("a.md", "b.md")), {
    minLength: 3,
    maxLength: 9,
  }),
  held: fc.subarray(["Brain/pending/a.md", "Brain/state/a.md", ".ssh/a.md"]),
  links: fc.array(fc.tuple(folderPath, fc.constantFrom(...LINK_NAMES), fc.nat()), {
    maxLength: 5,
  }),
  ignore: fc.option(fc.subarray(RULES), { freq: 5 }),
  include: fc.option(fc.subarray(ALLOWED, { minLength: 1 }), { freq: 2 }),
});
type Tree = typeof tree extends fc.Arbitrary<infer T> ? T : never;

const newFolder = (place: string): Folder => ({ kind: "folder", held: new Map(), place });
const joined = (place: string, name: string): string => (place === "" ? name : `${place}/${name}`);

/** The folder at `path`, made on the way; `null` where a name is taken, in any case. */
function folderAt(root: Folder, path: ReadonlyArray<string>): Folder | null {
  let here = root;
  for (const name of path) {
    let next = here.held.get(name);
    if (next === undefined) {
      if (isTaken(here, name)) return null;
      next = newFolder(joined(here.place, name));
      here.held.set(name, next);
    }
    if (next.kind !== "folder") return null;
    here = next;
  }
  return here;
}

/** A volume may ignore case, so no two names of one folder differ in case alone. */
const isTaken = (folder: Folder, name: string): boolean =>
  [...folder.held.keys()].some((held) => held.toLowerCase() === name.toLowerCase());

/** The tree in memory, and the same tree on disk below `root`. */
function plant(input: Tree, root: string): Folder {
  const top = newFolder("");
  top.held.set("Brain", newFolder("Brain"));
  settings(input.ignore, input.include, root);
  const places: string[] = [];
  const pages = [
    ...input.pages,
    ...input.held.map((rel) => [rel.split("/").slice(0, -1), "a.md"] as const),
  ];
  for (const [path, name] of pages) {
    const folder = folderAt(top, path);
    if (folder === null || isTaken(folder, name)) continue;
    folder.held.set(name, { kind: "page" });
    page(joined(folder.place, name), root);
    places.push(joined(folder.place, name));
    if (folder.place !== "") places.push(folder.place);
  }
  for (const [path, name, pick] of input.links) {
    if (places.length === 0) break;
    const folder = folderAt(top, path);
    const to = places[pick % places.length]!;
    const isPage = to.endsWith(".md");
    const linkName = isPage ? `${name}.md` : name;
    if (folder === null || isTaken(folder, linkName)) continue;
    folder.held.set(linkName, { kind: "link", to });
    link(joined(folder.place, linkName), to, isPage ? "page" : "folder", root);
    places.push(joined(folder.place, linkName));
  }
  return top;
}

/** What a place of the tree is and where it really lies, links followed to their end. */
function landing(top: Folder, rel: string): { entry: Entry; place: string } {
  let found: { entry: Entry; place: string } = { entry: top, place: "" };
  for (const name of rel.split("/")) {
    const entry = (found.entry as Folder).held.get(name)!;
    const place = joined(found.place, name);
    found = entry.kind === "link" ? landing(top, entry.to) : { entry, place };
  }
  return found;
}

const isWithin = (folder: string, rel: string): boolean =>
  rel === folder || rel.startsWith(`${folder}/`);
const neverWalked = (rel: string): boolean =>
  rel.split("/").some((name) => CORE.includes(name.toLowerCase())) ||
  HELD_BACK.some((folder) => isWithin(folder, rel));

/** An entry of a list as the matcher takes it. */
function ruleOf(entry: string): VaultPathRule {
  const raw = entry.replace(/^\.\//, "").replace(/\/$/, "");
  return { raw, kind: raw.includes("/") ? "path" : "name" };
}

/** The walk as it was before the core, over the tree in memory, with the core cut out. */
function reference(top: Folder, rules: VaultScopeRules): string[] {
  const found: string[] = [];
  const seen = new Set([""]);
  const walk = (folder: Folder, rel: string): void => {
    for (const name of [...folder.held.keys()].toSorted((a, b) => (a < b ? -1 : 1))) {
      const here = joined(rel, name);
      const { entry, place } = landing(top, joined(folder.place, name));
      if (neverWalked(here) || neverWalked(place)) continue;
      if (entry.kind === "page") {
        if (matchScope(here, rules).inScope) found.push(here);
      } else if (entry.kind === "folder" && mayDescend(here, rules) && !seen.has(place)) {
        seen.add(place);
        walk(entry, here);
      }
    }
  };
  walk(top, "");
  return found.toSorted();
}

describe("every tree, link and list", () => {
  const RUNS = 150;

  test("no walk reaches the core or a held-back folder, and every other path is judged as before", async () => {
    const met = { core: 0, followed: 0, pages: 0 };
    const defaultRules = scopeOf().rules.ignore.filter((rule) => !CORE.includes(rule.raw));
    await fc.assert(
      fc.property(tree, (input) => {
        const root = freshVault();
        try {
          const top = plant(input, root);
          const expected = reference(top, {
            ignore: input.ignore?.map(ruleOf) ?? defaultRules,
            include: input.include?.map(ruleOf) ?? null,
          });
          const pages = indexed(root);
          expect(pages).toEqual(expected);
          expect(counted(root)).toEqual(expected);
          for (const rel of pages) {
            expect(existsSync(at(rel, root))).toBe(true);
            expect(neverWalked(landing(top, rel).place)).toBe(false);
          }
          const { rules } = scopeOf(root);
          for (const name of CORE)
            expect(matchScope(`x/${name}/a.md`, rules).reason).toBe("ignored");
          met.pages += pages.length;
          met.followed += pages.filter((rel) => /(?:^|\/)(?:0link|keys|zlink)/.test(rel)).length;
          met.core += input.links.length > 0 && input.held.includes(".ssh/a.md") ? 1 : 0;
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }),
      { numRuns: RUNS, seed: 20261225 },
    );
    // The trees held what the statement is about.
    expect(met.pages).toBeGreaterThan(RUNS);
    expect(met.followed).toBeGreaterThan(RUNS / 10);
    expect(met.core).toBeGreaterThan(RUNS / 10);
  });
});
