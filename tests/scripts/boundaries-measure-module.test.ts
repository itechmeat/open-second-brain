import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { catalogue, declaration, shim } from "../helpers/boundaries-modules-fixture.ts";
import { gateFixtures, run, update, write } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf } = gateFixtures(tempDirs());

const CLAIMED = "this file is claimed into this module";
const REMOVED = "the import is removed";
const ANY_CLAIMS = "a module claims this file and the import uses its door";

/**
 * The tree of the listing, in planned order: `core/fs` (kernel,
 * declared), `core/hostrow` (host), `core/store` (storage),
 * `core/sessions` (domain, declared, fed by `core/feed` and the flat-root
 * group `sess-*.ts`), `core/web` (host), `core/later` and `core/user`
 * (domain), `core/ghost` (domain, fed by `core/ghostfeed`, whose root
 * does not exist, with a C2 entry) and `cli` (composition, imported by a
 * hook). `core/loose` is planned for no module.
 */
const TREE: Readonly<Record<string, string>> = {
  "docs/module-catalogue.json": catalogue(
    { name: "core/fs", layer: "kernel" },
    { name: "core/hostrow", layer: "host" },
    { name: "core/store", layer: "storage" },
    {
      name: "core/sessions",
      layer: "domain",
      allow: ["core/fs"],
      units: ["core/feed"],
      groups: ["core/sess-*.ts"],
    },
    { name: "core/web", layer: "host" },
    { name: "core/later", layer: "domain" },
    { name: "core/user", layer: "domain" },
    { name: "core/ghost", layer: "domain", units: ["core/ghostfeed"] },
    { name: "cli", layer: "composition" },
  ),
  "package-files.txt": `# Maximum packed size: 1 bytes\n# Maximum unpacked size: 1 bytes\nhooks/h.ts\n`,
  "src/core/fs/module.json": declaration("kernel"),
  "src/core/fs/index.ts": `export { read } from "./read.ts";\n`,
  "src/core/fs/read.ts": `export function read(): number {\n  return 1;\n}\n`,
  "src/core/sessions/module.json": declaration("domain", ["core/fs"]),
  "src/core/sessions/index.ts": `export { open } from "./open.ts";\nexport type { Kind } from "./kind.ts";\n`,
  "src/core/sessions/kind.ts": `export type Kind = "a" | "b";\n`,
  "src/core/sessions/open.ts": [
    `import { read } from "../fs/index.ts";`,
    `import { read as inner } from "../fs/read.ts";`,
    `import { f } from "../feed/f.ts";`,
    `import { s } from "../store/s.ts";`,
    `import { w } from "../web/w.ts";`,
    `import { h } from "../hostrow/h.ts";`,
    `import { z } from "../later/z.ts";`,
    `import { l } from "../loose/l.ts";`,
    `import { old } from "../loose/old.ts";`,
    `export const secret = 1;`,
    `export const devOnly = 2;`,
    `export const open = (): number => read() + inner() + f + s + w + h + z + l + old + Number(process.env.N);`,
    ``,
  ].join("\n"),
  "src/core/feed/f.ts": `import { open } from "../sessions/open.ts";\nexport const f = 1;\nexport const g = open;\n`,
  "src/core/sess-flat.ts": `export const flat = 1;\n`,
  "src/core/store/s.ts": `import { open } from "../sessions/index.ts";\nexport const s = 1;\nexport const t = open;\n`,
  "src/core/store/s2.ts": `import { open } from "../sessions/index.ts";\nexport const s2 = open;\n`,
  "src/core/web/w.ts": `import { open } from "../sessions/open.ts";\nexport const w = 1;\nexport const v = open;\n`,
  "src/core/hostrow/h.ts": `export const h = 1;\n`,
  "src/core/later/z.ts": `export const z = 1;\n`,
  "src/core/user/u.ts": `import { open } from "../sessions/open.ts";\nimport type { Kind } from "../sessions/kind.ts";\nexport const u = (k: Kind): unknown => [open, k];\n`,
  "src/core/loose/l.ts": `export const l = 1;\nexport const old = 2;\n`,
  "src/core/loose/old.ts": shim("./l.ts"),
  "src/core/loose/u.ts": `import { open } from "../sessions/open.ts";\nexport const lu = open;\n`,
  "src/core/loose/v.ts": `import { open } from "../sessions/index.ts";\nexport const lv = open;\n`,
  "src/core/ghostfeed/g.ts": `export const g = Number(process.env.G);\n`,
  "src/cli/c.ts": `export const c = 1;\n`,
  "tests/s.test.ts": `import { secret } from "../src/core/sessions/open.ts";\nexport const t = secret;\n`,
  "scripts/dev.ts": `import { devOnly } from "../src/core/sessions/open.ts";\nexport const d = devOnly;\n`,
  "hooks/h.ts": `import { open } from "../src/core/sessions/open.ts";\nexport const hk = open;\n`,
  "hooks/hc.ts": `import { c } from "../src/cli/c.ts";\nexport const hc = c;\n`,
};

/** The cut list line that names the edge of `src/core/loose/u.ts` into the module. */
const CUT = `{"level":"module","set":"value","from":"src/core/loose/u.ts","to":"src/core/sessions/open.ts"}\n`;

/** The tree, recorded by its first update, with the cut line written after it. */
function recordedTree(): string {
  const root = treeOf(TREE);
  expect(update(root).code).toBe(0);
  write(root, { "boundaries/cycle-cuts.jsonl": CUT });
  return root;
}

const ROOT = recordedTree();

function measure(root: string, ...argv: ReadonlyArray<string>) {
  return run(root, ["--measure", ...argv]);
}

/** Every file of a tree with its text, by path. */
function snapshot(root: string, dir = ""): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory())
      for (const [inner, text] of snapshot(root, path)) files.set(inner, text);
    else files.set(path, readFileSync(join(root, path), "utf8"));
  }
  return files;
}

describe("the listing of one module", () => {
  test("every line of the declared module core/sessions", () => {
    const result = measure(ROOT, "--module", "core/sessions");
    expect(result.code).toBe(0);
    expect(result.stdout.split("\n").filter((line) => line !== "")).toEqual([
      "file src/core/sessions/index.ts",
      "file src/core/sessions/kind.ts",
      "file src/core/sessions/open.ts",
      "planned src/core/feed/f.ts",
      "planned src/core/sess-flat.ts",
      "allow core/fs",
      `exception core/feed/f.ts core/sessions ${CLAIMED}`,
      `exception core/hostrow/h.ts core/hostrow ${REMOVED}`,
      `exception core/later/z.ts core/later ${REMOVED}`,
      `exception core/loose/l.ts unassigned ${ANY_CLAIMS}`,
      `exception core/loose/old.ts unassigned ${ANY_CLAIMS}`,
      "exception core/store/s.ts core/store core/store claims this file and the import uses its door",
      `exception core/web/w.ts core/web ${REMOVED}`,
      "inner src/core/fs/read.ts",
      "shim src/core/loose/old.ts",
      "host src/core/hostrow/h.ts",
      "host src/core/web/w.ts",
      "later src/core/later/z.ts",
      "carried C2 src/core/sessions/open.ts",
      "carried R4 src/core/sessions/open.ts src/core/loose/old.ts",
      "incoming hooks/h.ts src/core/sessions/open.ts value eligible",
      "incoming scripts/dev.ts src/core/sessions/open.ts value development",
      "incoming src/core/feed/f.ts src/core/sessions/open.ts value planned",
      "incoming src/core/loose/u.ts src/core/sessions/open.ts value forbidden",
      "incoming src/core/loose/v.ts src/core/sessions/index.ts value eligible",
      "incoming src/core/store/s.ts src/core/sessions/index.ts value reachable",
      "incoming src/core/store/s2.ts src/core/sessions/index.ts value forbidden",
      "incoming src/core/user/u.ts src/core/sessions/kind.ts type eligible",
      "incoming src/core/user/u.ts src/core/sessions/open.ts value eligible",
      "incoming src/core/web/w.ts src/core/sessions/open.ts value reachable",
      "incoming tests/s.test.ts src/core/sessions/open.ts value development",
      "door src/core/sessions/index.ts open value",
      "door src/core/sessions/kind.ts Kind type",
      "door src/core/sessions/open.ts open value",
      "level declared",
      "unmet 1 2",
      "unmet 3 8",
      "unmet 5 1",
    ]);
  });

  test("the JSON form holds the same facts", () => {
    const result = measure(ROOT, "--module", "core/sessions", "--json");
    expect(result.code).toBe(0);
    const listing = JSON.parse(result.stdout);
    expect(listing.module).toBe("core/sessions");
    expect(listing.exceptions).toContainEqual({
      imports: "core/later/z.ts",
      owner: "core/later",
      form: REMOVED,
    });
    expect(listing.markers).toContainEqual({ marker: "inner", path: "src/core/fs/read.ts" });
    expect(listing.incoming).toContainEqual({
      from: "src/core/user/u.ts",
      to: "src/core/sessions/kind.ts",
      kinds: ["type"],
      class: "eligible",
    });
    expect(listing.door).toContainEqual({
      file: "src/core/sessions/kind.ts",
      name: "Kind",
      kind: "type",
    });
    expect(listing.carried).toContainEqual({ rule: "C2", file: "src/core/sessions/open.ts" });
    expect(listing.level).toEqual({ level: "declared", unmet: { "1": 2, "3": 8, "5": 1 } });
  });

  test("a declared dependency the layers or the order forbid is marked later even at its door", () => {
    const result = measure(ROOT, "--module", "core/store");
    expect(result.code).toBe(0);
    const lines = result.stdout.split("\n");
    expect(lines).toContain("allow core/sessions");
    expect(lines).toContain("later src/core/sessions/index.ts");
  });

  test("a destructured dynamic import names each property it takes, a rest element the whole file", () => {
    const root = treeOf({
      "docs/module-catalogue.json": catalogue(
        { name: "core/d", layer: "domain" },
        { name: "cli", layer: "composition" },
      ),
      "src/core/d/d.ts": `export const open = 1;\nexport const shut = 2;\nexport const other = 3;\n`,
      "src/cli/h.ts": `export const h = async (): Promise<unknown> => {\n  const { open, shut: close } = await import("../core/d/d.ts");\n  return [open, close];\n};\n`,
      "src/cli/r.ts": `export const r = async (): Promise<unknown> => {\n  const { ...all } = await import("../core/d/d.ts");\n  return all;\n};\n`,
    });
    expect(update(root).code).toBe(0);
    const result = measure(root, "--module", "core/d");
    expect(result.code).toBe(0);
    expect(result.stdout.split("\n").filter((line) => line.startsWith("door "))).toEqual([
      "door src/core/d/d.ts * value",
      "door src/core/d/d.ts open value",
      "door src/core/d/d.ts shut value",
    ]);
  });

  test("a row whose root does not exist lists its planned files, no file, and their entries", () => {
    const result = measure(ROOT, "--module", "core/ghost");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "planned src/core/ghostfeed/g.ts\ncarried C2 src/core/ghostfeed/g.ts\nlevel undeclared\n",
    );
  });

  test("an importer outside src/ is judged as composition, which may not import composition", () => {
    const result = measure(ROOT, "--module", "cli");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      "file src/cli/c.ts\nincoming hooks/hc.ts src/cli/c.ts value forbidden\nlevel undeclared\n",
    );
  });

  test("the listing writes nothing", () => {
    const before = snapshot(ROOT);
    measure(ROOT, "--module", "core/sessions");
    measure(ROOT, "--module", "core/ghost", "--json");
    expect(snapshot(ROOT)).toEqual(before);
  });

  test("a name no catalogue row holds is a usage error", () => {
    const result = measure(ROOT, "--module", "core/nothing");
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.findings).toEqual([
      "--measure: no row of docs/module-catalogue.json names core/nothing",
    ]);
  });
});
