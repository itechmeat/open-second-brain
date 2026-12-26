import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * Vault graph import (Vault portability suite, Feature 5, Task 4).
 *
 * `importVaultGraph` reconstructs page stubs (frontmatter title + single
 * typed relations, body wikilinks) under three conflict modes - skip
 * (default) / overwrite / merge. Writes go through the atomic writer and
 * `ensureInsideVault`; skip is idempotent; export -> import -> export
 * round-trips body links and single relations.
 */

import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  mkdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  exportVaultGraph,
  importVaultGraph,
} from "../../../../src/core/brain/portability/graph.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS } from "../../../helpers/platform.ts";
import { holdNote, withStepBeforeLock, withStepBeforeName } from "../../../helpers/held-note.ts";
import { testPortabilityPolicy } from "../../../helpers/portability-policy.ts";

let vault: string;
beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-graph-import-"));
});
afterEach(() => rmSync(vault, { recursive: true, force: true }));

const GRAPH: {
  version: string;
  nodes: Array<{
    id: string;
    path: string;
    title: string;
    links: string[];
    relations: Record<string, string[]>;
  }>;
} = {
  version: "1",
  nodes: [
    {
      id: "Alpha",
      path: "Notes/Alpha.md",
      title: "Alpha",
      links: ["Beta"],
      relations: { related: ["Gamma"] },
    },
    { id: "Beta", path: "Notes/Beta.md", title: "Beta", links: [], relations: {} },
  ],
};

describe("importVaultGraph", () => {
  test("creates page stubs and round-trips links + single relations", () => {
    const res = importVaultGraph(vault, GRAPH, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      mode: "skip",
      configPath: defaultConfigPath(),
    });
    expect(res.created.toSorted()).toEqual(["Notes/Alpha.md", "Notes/Beta.md"]);
    expect(existsSync(join(vault, "Notes", "Alpha.md"))).toBe(true);

    const re = exportVaultGraph(vault);
    const alpha = re.nodes.find((n) => n.id === "Alpha")!;
    expect(alpha.links).toContain("Beta");
    expect(alpha.relations["related"]).toContain("Gamma");
  });

  test("skip mode is idempotent and never overwrites", () => {
    importVaultGraph(vault, GRAPH, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      mode: "skip",
      configPath: defaultConfigPath(),
    });
    const before = readFileSync(join(vault, "Notes", "Alpha.md"), "utf8");
    const res = importVaultGraph(vault, GRAPH, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      mode: "skip",
      configPath: defaultConfigPath(),
    });
    expect(res.skipped).toContain("Notes/Alpha.md");
    expect(res.created).toHaveLength(0);
    expect(readFileSync(join(vault, "Notes", "Alpha.md"), "utf8")).toBe(before);
  });

  test.each([
    ["before its lock", withStepBeforeLock],
    ["after its last look", withStepBeforeName],
  ])("a page another writer makes %s is left as it is and named", async (_, withStep) => {
    const alpha = join(vault, "Notes", "Alpha.md");
    const result = await withStep(
      alpha,
      () => writeFileSync(alpha, "made meanwhile\n"),
      () =>
        importVaultGraph(vault, GRAPH, {
          policy: testPortabilityPolicy,
          platformDirsEnv: processDirsEnv(),
          mode: "overwrite",
          configPath: defaultConfigPath(),
        }),
    );
    expect(readFileSync(alpha, "utf8")).toBe("made meanwhile\n");
    expect(result.rejected).toEqual(["Notes/Alpha.md"]);
    expect(result.unreadablePages.map((page) => page.path)).toEqual(["Notes/Alpha.md"]);
    expect(result.unreadablePages[0]!.reason).toContain("already exists");
    expect(result.created).toEqual(["Notes/Beta.md"]);
  });

  test("overwrite mode replaces an existing page", () => {
    mkdirSync(join(vault, "Notes"), { recursive: true });
    writeFileSync(join(vault, "Notes", "Beta.md"), "---\ntitle: Old\n---\nold body\n", "utf8");
    const res = importVaultGraph(vault, GRAPH, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      mode: "overwrite",
      configPath: defaultConfigPath(),
    });
    expect(res.overwritten).toContain("Notes/Beta.md");
    expect(readFileSync(join(vault, "Notes", "Beta.md"), "utf8")).not.toContain("old body");
  });

  test("merge mode keeps the prose and every field of an existing page", () => {
    mkdirSync(join(vault, "Notes"), { recursive: true });
    const block = "---\ntitle: My Alpha\n# mine\nplace:\n  city: Lyon\nnote: |\n  one\n---\n";
    writeFileSync(join(vault, "Notes", "Alpha.md"), `${block}Prose with [[Delta]].\n`, "utf8");
    const merge = () =>
      importVaultGraph(vault, GRAPH, {
        policy: testPortabilityPolicy,
        platformDirsEnv: processDirsEnv(),
        mode: "merge",
        configPath: defaultConfigPath(),
      });
    expect(merge().merged).toContain("Notes/Alpha.md");
    const once = readFileSync(join(vault, "Notes", "Alpha.md"), "utf8");
    expect(once).toContain(block.slice(0, -4));
    expect(once).toContain("Prose with [[Delta]].");
    expect(once).toContain("[[Beta]]");
    merge();
    expect(readFileSync(join(vault, "Notes", "Alpha.md"), "utf8")).toBe(once);
  });

  test("merge mode names a page another writer holds and says why", () => {
    const page = join(vault, "Notes", "Alpha.md");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    writeFileSync(page, "old body\n", "utf8");
    const letGo = holdNote(page);
    try {
      const result = importVaultGraph(vault, GRAPH, {
        policy: testPortabilityPolicy,
        platformDirsEnv: processDirsEnv(),
        mode: "merge",
        configPath: defaultConfigPath(),
      });
      expect(result.rejected).toEqual(["Notes/Alpha.md"]);
      expect(result.unreadablePages.map((left) => left.path)).toEqual(["Notes/Alpha.md"]);
      expect(result.unreadablePages[0]!.reason).toContain("another writer holds the page");
    } finally {
      letGo();
    }
    expect(readFileSync(page, "utf8")).toBe("old body\n");
  });

  test("merge mode writes only known relations as fields, each target once, however it is spelled", () => {
    const page = join(vault, "Notes", "Alpha.md");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    writeFileSync(page, "---\ntitle: Alpha\nextends:\nrelated: [[Gamma]]\n---\nText.\n");
    const node = {
      ...GRAPH.nodes[0]!,
      links: ["[[Beta]]", "Beta#part", "photo.png"],
      relations: {
        related: ["[[Gamma|the third]]"],
        extends: ["Base"],
        visibility: ["Plan"],
        constructor: ["Site"],
      },
    };
    const merge = () =>
      importVaultGraph(
        vault,
        { nodes: [node] },
        {
          policy: testPortabilityPolicy,
          platformDirsEnv: processDirsEnv(),
          mode: "merge",
          configPath: defaultConfigPath(),
        },
      );
    const merged =
      '---\ntitle: Alpha\nextends: "[[Base]]"\nrelated: [[Gamma]]\n---\nText.\n\n' +
      "- [[Beta]]\n- [[Plan]]\n- [[Site]]\n- [[photo.png]]\n";
    for (let run = 0; run < 2; run++) {
      expect(merge().merged).toEqual(["Notes/Alpha.md"]);
      expect(readFileSync(page, "utf8")).toBe(merged);
    }
  });

  test("merge mode replaces no value and lists no picture twice", () => {
    const page = join(vault, "Notes", "Alpha.md");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    const text = '---\ntitle: Alpha\nrelated: "[[#Part]]"\n---\n![[photo.png|300]]\n';
    writeFileSync(page, text);
    const node = {
      ...GRAPH.nodes[0]!,
      links: ["photo.png"],
      relations: { related: ["Gamma"], extends: ["Base"], Extends: ["Other"] },
    };
    importVaultGraph(
      vault,
      { nodes: [node] },
      {
        policy: testPortabilityPolicy,
        platformDirsEnv: processDirsEnv(),
        mode: "merge",
        configPath: defaultConfigPath(),
      },
    );
    expect(readFileSync(page, "utf8")).toBe(
      text.replace("\n---\n!", '\nextends: "[[Base]]"\n---\n!') + "\n- [[Gamma]]\n- [[Other]]\n",
    );
  });

  test("merge mode adds media only when no live link or embed already names it", () => {
    const page = join(vault, "Notes", "Alpha.md");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    const body =
      "Inline `![[photo.png]]`, escaped \\[[photo.png]] and ![[already.png|300]].\n" +
      "| ![[table.png\\|300]] |";
    writeFileSync(page, `---\ntitle: Alpha\n---\n${body}\n`);
    const node = {
      ...GRAPH.nodes[0]!,
      links: ["photo.png", "already.png", "table.png"],
      relations: {},
    };
    importVaultGraph(
      vault,
      { nodes: [node] },
      {
        policy: testPortabilityPolicy,
        platformDirsEnv: processDirsEnv(),
        mode: "merge",
        configPath: defaultConfigPath(),
      },
    );
    expect(readFileSync(page, "utf8")).toBe(`---\ntitle: Alpha\n---\n${body}\n\n- [[photo.png]]\n`);
  });

  test("merge mode keeps an embed between mid-line tilde runs from repeating", () => {
    const page = join(vault, "Notes", "Alpha.md");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    const body = "Use ~~~ as a separator.\n![[photo.png]]\nEnd ~~~ here.";
    writeFileSync(page, `---\ntitle: Alpha\n---\n${body}\n`);
    const res = importVaultGraph(
      vault,
      { nodes: [{ ...GRAPH.nodes[0]!, links: ["photo.png"], relations: {} }] },
      {
        policy: testPortabilityPolicy,
        platformDirsEnv: processDirsEnv(),
        mode: "merge",
        configPath: defaultConfigPath(),
      },
    );
    expect(res.merged).toEqual(["Notes/Alpha.md"]);
    expect(readFileSync(page, "utf8")).toBe(`---\ntitle: Alpha\n---\n${body}\n`);
  });

  test("merge mode keeps an unrepresentable link target from repeating", () => {
    const page = join(vault, "Notes", "Alpha.md");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    writeFileSync(page, "---\ntitle: Alpha\n---\nText.\n");
    const merge = () =>
      importVaultGraph(
        vault,
        { nodes: [{ ...GRAPH.nodes[0]!, links: ["Paper [2020] notes"], relations: {} }] },
        {
          policy: testPortabilityPolicy,
          platformDirsEnv: processDirsEnv(),
          mode: "merge",
          configPath: defaultConfigPath(),
        },
      );
    expect(merge().merged).toEqual(["Notes/Alpha.md"]);
    const once = readFileSync(page, "utf8");
    expect(once.match(/\[\[Paper \[2020\] notes\]\]/g)).toHaveLength(1);
    expect(merge().merged).toEqual(["Notes/Alpha.md"]);
    expect(readFileSync(page, "utf8")).toBe(once);
  });

  test("merge mode keeps a target ending in a backslash from repeating", () => {
    const page = join(vault, "Notes", "Alpha.md");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    writeFileSync(page, "---\ntitle: Alpha\n---\nText.\n");
    const merge = () =>
      importVaultGraph(
        vault,
        { nodes: [{ ...GRAPH.nodes[0]!, links: ["Page\\"], relations: {} }] },
        {
          policy: testPortabilityPolicy,
          platformDirsEnv: processDirsEnv(),
          mode: "merge",
          configPath: defaultConfigPath(),
        },
      );
    expect(merge().merged).toEqual(["Notes/Alpha.md"]);
    const once = readFileSync(page, "utf8");
    expect(once.split("[[Page\\]]")).toHaveLength(2);
    expect(merge().merged).toEqual(["Notes/Alpha.md"]);
    expect(readFileSync(page, "utf8")).toBe(once);
  });

  test("merge mode appends after a closed fence, including one in a list item", () => {
    const page = join(vault, "Notes", "Alpha.md");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    for (const body of [
      "````md\n```\nexample\n````",
      "- ```js\n  code\n  ```",
      "> ```\n> code\n> ```",
      "- ```js\n  code\nparagraph",
      "- > ~~~\n  > code\n  > ~~~",
      "> ```\n> example",
      "- ~~~\n  code",
      "> - ~~~\n>   a\n>\n>   b",
      "> ~~~\n> a\n\n> ~~~\n> b\n> ~~~",
      "> - ~~~\n>   a\n>\n>   b\n>   ~~~",
      "    ~~~\n    indented code\n    ~~~",
    ]) {
      const text = `---\ntitle: Alpha\n---\n${body}\n`;
      writeFileSync(page, text);
      const res = importVaultGraph(
        vault,
        { nodes: [{ ...GRAPH.nodes[0]!, links: ["Beta"], relations: {} }] },
        {
          policy: testPortabilityPolicy,
          platformDirsEnv: processDirsEnv(),
          mode: "merge",
          configPath: defaultConfigPath(),
        },
      );
      expect(res.merged).toEqual(["Notes/Alpha.md"]);
      expect(readFileSync(page, "utf8")).toContain("- [[Beta]]");
    }
  });

  test("merge mode rejects a page whose text ends inside an open fence", () => {
    const page = join(vault, "Notes", "Alpha.md");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    for (const text of [
      "---\ntitle: Alpha\n---\n~~~\nexample",
      "---\ntitle: Alpha\n---\n```\n\t~~~\ncode",
    ]) {
      writeFileSync(page, text);
      const res = importVaultGraph(
        vault,
        { nodes: [{ ...GRAPH.nodes[0]!, links: ["Beta"] }] },
        {
          policy: testPortabilityPolicy,
          platformDirsEnv: processDirsEnv(),
          mode: "merge",
          configPath: defaultConfigPath(),
        },
      );
      expect(res.rejected).toEqual(["Notes/Alpha.md"]);
      expect(readFileSync(page, "utf8")).toBe(text);
    }
  });

  test("merge mode rejects a page it cannot change and goes on", () => {
    mkdirSync(join(vault, "Notes"), { recursive: true });
    const latin = Buffer.from("---\ntitle: A\n---\nCaf\xe9\n", "latin1");
    writeFileSync(join(vault, "Notes", "Alpha.md"), latin);
    const res = importVaultGraph(vault, GRAPH, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      mode: "merge",
      configPath: defaultConfigPath(),
    });
    expect(res).toMatchObject({ rejected: ["Notes/Alpha.md"], created: ["Notes/Beta.md"] });
    expect(readFileSync(join(vault, "Notes", "Alpha.md"))).toEqual(latin);
  });

  test("merge mode unions wikilinks with an existing page", () => {
    mkdirSync(join(vault, "Notes"), { recursive: true });
    writeFileSync(
      join(vault, "Notes", "Alpha.md"),
      "---\ntitle: Alpha\n---\nexisting link to [[Delta]].\n",
      "utf8",
    );
    const res = importVaultGraph(vault, GRAPH, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      mode: "merge",
      configPath: defaultConfigPath(),
    });
    expect(res.merged).toContain("Notes/Alpha.md");
    const alpha = exportVaultGraph(vault).nodes.find((n) => n.id === "Alpha")!;
    expect(alpha.links).toContain("Beta"); // incoming
    expect(alpha.links).toContain("Delta"); // pre-existing
  });

  test("rejects a node path that escapes the vault", () => {
    const evil = {
      version: "1",
      nodes: [{ id: "x", path: "../escape.md", title: "x", links: [], relations: {} }],
    };
    const res = importVaultGraph(vault, evil, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      mode: "overwrite",
      configPath: defaultConfigPath(),
    });
    expect(res.created).toHaveLength(0);
    expect(res.rejected).toContain("../escape.md");
    expect(existsSync(join(vault, "..", "escape.md"))).toBe(false);
  });

  test("rejects a malformed node and continues with the valid ones", () => {
    const mixed = {
      version: "1",
      nodes: [
        { path: 42 }, // path not a string
        { path: "Notes/BadLinks.md", links: [7] }, // links not strings
        { path: "Notes/BadRel.md", relations: { related: "x" } }, // relations value not an array
        { path: "Notes/Good.md", title: "Good", links: ["Beta"], relations: {} },
      ],
    };
    const res = importVaultGraph(vault, mixed as never, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      mode: "overwrite",
      configPath: defaultConfigPath(),
    });
    expect(res.created).toEqual(["Notes/Good.md"]);
    expect(res.rejected).toContain("Notes/BadLinks.md");
    expect(res.rejected).toContain("Notes/BadRel.md");
    expect(res.rejected).toContain("42");
    expect(existsSync(join(vault, "Notes", "Good.md"))).toBe(true);
    expect(existsSync(join(vault, "Notes", "BadLinks.md"))).toBe(false);
  });

  test("the Brain machinery root is refused in every mode (t_sec_graph_brain_root)", () => {
    // `skip` still CREATES a missing target and `overwrite` rewrites an
    // existing one, so a bundle must not be able to plant or replace
    // standing rules or the write binding's own config in either.
    for (const mode of ["skip", "overwrite", "merge"] as const) {
      const hostile = {
        version: "1",
        nodes: [
          {
            id: "Rules",
            path: "Brain/standing-rules.md",
            title: "Rules",
            links: [],
            relations: {},
          },
          { id: "Cfg", path: "Brain/_brain.yaml", title: "Cfg", links: [], relations: {} },
        ],
      };
      const res = importVaultGraph(vault, hostile, {
        policy: testPortabilityPolicy,
        platformDirsEnv: processDirsEnv(),
        mode,
        configPath: defaultConfigPath(),
      });
      expect(res.rejected).toContain("Brain/standing-rules.md");
      expect(res.rejected).toContain("Brain/_brain.yaml");
      expect(res.created).toHaveLength(0);
      expect(res.overwritten).toHaveLength(0);
      expect(existsSync(join(vault, "Brain", "standing-rules.md"))).toBe(false);
      expect(existsSync(join(vault, "Brain", "_brain.yaml"))).toBe(false);
    }
  });
  test("every spelling that lands in Brain/ is refused, not just the canonical one", () => {
    // Each of these opens the machinery root on some filesystem this
    // project ships on: `.`/`..` collapse on every OS, a backslash is a separator
    // on Windows, and case / trailing-dot variants open `Brain/` on the
    // case-insensitive defaults of macOS and Windows.
    mkdirSync(join(vault, "Brain"));
    const spellings = [
      "./Brain/standing-rules.md",
      "x/../Brain/standing-rules.md",
      "Notes/./../Brain/pinned.md",
      "brain/standing-rules.md",
      "BRAIN/pinned.md",
      "Brain./pinned.md",
      "Brain\\standing-rules.md",
      "/Brain/standing-rules.md",
    ];
    const hostile = {
      version: "1",
      nodes: [
        ...spellings.map((path) => ({ id: path, path, title: "x", links: [], relations: {} })),
        { id: "Ok", path: "Brainstorm/Ok.md", title: "Ok", links: [], relations: {} },
      ],
    };
    const res = importVaultGraph(vault, hostile, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      mode: "overwrite",
      configPath: defaultConfigPath(),
    });
    expect(res.rejected.toSorted()).toEqual(spellings.toSorted());
    // A folder that merely starts with the letters is not the Brain root.
    expect(res.created).toEqual(["Brainstorm/Ok.md"]);
    expect(readdirSync(join(vault, "Brain"))).toEqual([]);
    // Nothing was created beside it either: no `brain/`, no `x/`.
    expect(readdirSync(vault).toSorted()).toEqual(["Brain", "Brainstorm"]);
  });

  test("a version control or key folder takes no page, by name, in any case or through a link", () => {
    for (const dir of [".ssh", "deep/.git", "Shown"]) {
      mkdirSync(join(vault, dir), { recursive: true });
    }
    symlinkSync(join(vault, ".ssh"), join(vault, "keys"), "junction");
    // The name alone refuses, wherever the folder leads.
    symlinkSync(join(vault, "Shown"), join(vault, ".AWS"), "junction");
    const paths = [".ssh/a.md", ".AWS/b.md", "deep/.git/c.md", "keys/d.md"];
    const res = importVaultGraph(
      vault,
      {
        nodes: ["Notes/Ok.md", ...paths].map((path) => ({
          id: path,
          path,
          title: "x",
          links: [],
          relations: {},
        })),
      },
      {
        policy: testPortabilityPolicy,
        platformDirsEnv: processDirsEnv(),
        mode: "overwrite",
        configPath: defaultConfigPath(),
      },
    );
    expect(res.rejected.toSorted()).toEqual(paths.toSorted());
    expect(res.created).toEqual(["Notes/Ok.md"]);
    expect(readdirSync(join(vault, ".ssh"))).toEqual([]);
    expect(readdirSync(join(vault, "deep", ".git"))).toEqual([]);
    expect(readdirSync(join(vault, "Shown"))).toEqual([]);
  });

  test.skipIf(IS_WINDOWS)("a vault folder that is a symlink into Brain/ is refused", () => {
    mkdirSync(join(vault, "Brain"));
    symlinkSync(join(vault, "Brain"), join(vault, "Shortcut"));
    const graph = {
      version: "1",
      nodes: [
        { id: "R", path: "Shortcut/standing-rules.md", title: "R", links: [], relations: {} },
      ],
    };
    const res = importVaultGraph(vault, graph, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      mode: "overwrite",
      configPath: defaultConfigPath(),
    });
    expect(res.rejected).toEqual(["Shortcut/standing-rules.md"]);
    expect(readdirSync(join(vault, "Brain"))).toEqual([]);
  });

  test.skipIf(IS_WINDOWS)(
    "a node whose landing path cannot be resolved is rejected, not fatal",
    () => {
      writeFileSync(join(vault, "existing.md"), "x\n");
      symlinkSync(join(vault, "loop-b"), join(vault, "loop-a"));
      symlinkSync(join(vault, "loop-a"), join(vault, "loop-b"));
      const graph = {
        version: "1",
        nodes: [
          { id: "F", path: "existing.md/x.md", title: "F", links: [], relations: {} },
          { id: "L", path: "loop-a/x.md", title: "L", links: [], relations: {} },
          { id: "Ok", path: "Notes/Ok.md", title: "Ok", links: [], relations: {} },
        ],
      };
      const res = importVaultGraph(vault, graph, {
        policy: testPortabilityPolicy,
        platformDirsEnv: processDirsEnv(),
        mode: "overwrite",
        configPath: defaultConfigPath(),
      });
      expect(res.rejected).toEqual(["existing.md/x.md", "loop-a/x.md"]);
      expect(res.created).toEqual(["Notes/Ok.md"]);
    },
  );
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "an overwrite names a page it cannot read, leaves it and goes on",
  () => {
    const locked = join(vault, "Notes", "Alpha.md");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    const before = "---\nvisibility: private\n---\n\nmine\n";
    writeFileSync(locked, before);
    chmodSync(locked, 0o000);
    const result = importVaultGraph(vault, GRAPH, {
      policy: testPortabilityPolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
      mode: "overwrite",
    });
    chmodSync(locked, 0o600);
    expect(readFileSync(locked, "utf8")).toBe(before);
    expect(result.rejected).toEqual(["Notes/Alpha.md"]);
    expect(result.unreadablePages).toEqual([
      { path: "Notes/Alpha.md", reason: expect.stringContaining("could not be read (EACCES)") },
    ]);
    expect(result.created).toEqual(["Notes/Beta.md"]);
  },
);
