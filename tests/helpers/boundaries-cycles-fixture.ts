/**
 * The starting tree T of the cycle report tests: three planned modules
 * `core/a`, `core/b` and `core/c` in that order, fed by their own units,
 * with value imports a to b, b to c and c to a, one type-only import a
 * to c, a flat-root file claimed by `core/b` that a file of `core/a`
 * imports, a flat-root file no group claims, and two files of `core/c`
 * that import each other, one of them only by a dynamic `import()`.
 */

import type { Row } from "./boundaries-modules-fixture.ts";
import { catalogue } from "./boundaries-modules-fixture.ts";

export const ROW_A: Row = { name: "core/a", layer: "domain", units: ["core/a"] };
export const ROW_B: Row = {
  name: "core/b",
  layer: "domain",
  units: ["core/b"],
  groups: ["core/claimed.ts"],
};
export const ROW_C: Row = { name: "core/c", layer: "domain", units: ["core/c"] };

export const A_RING = `import { b } from "../b/ring.ts";\nimport type { C } from "../c/types.ts";\nimport { claimed } from "../claimed.ts";\nexport const a: C = b + claimed;\n`;
export const C_RING = `import { a } from "../a/ring.ts";\nexport const c = (): number => a;\n`;
export const TWO = `export const two = 2;\nexport async function later(): Promise<unknown> {\n  return import("./one.ts");\n}\n`;

export const T: Readonly<Record<string, string>> = {
  "docs/module-catalogue.json": catalogue(ROW_A, ROW_B, ROW_C),
  "src/core/a/ring.ts": A_RING,
  "src/core/b/ring.ts": `import { c } from "../c/ring.ts";\nexport const b = 1;\nexport const viaC = c;\n`,
  "src/core/c/ring.ts": C_RING,
  "src/core/c/types.ts": `export type C = number;\n`,
  "src/core/c/one.ts": `import { two } from "./two.ts";\nexport const one = two;\n`,
  "src/core/c/two.ts": TWO,
  "src/core/claimed.ts": `export const claimed = 1;\n`,
  "src/core/orphan.ts": `export const orphan = 1;\n`,
};

/** The proposals of T, sorted by level, set, importing file and target. */
export const T_PROPOSALS = [
  { level: "file", set: "runTime", from: "src/core/c/two.ts", to: "src/core/c/one.ts" },
  { level: "module", set: "all", from: "src/core/a/ring.ts", to: "src/core/c/types.ts" },
  { level: "module", set: "value", from: "src/core/a/ring.ts", to: "src/core/b/ring.ts" },
  { level: "module", set: "value", from: "src/core/a/ring.ts", to: "src/core/claimed.ts" },
  { level: "module", set: "value", from: "src/core/b/ring.ts", to: "src/core/c/ring.ts" },
] as const;

/** The cut list the first update makes of T, byte for byte. */
export const T_CUTS = `${T_PROPOSALS.map((proposal) => JSON.stringify(proposal)).join("\n")}\n`;
