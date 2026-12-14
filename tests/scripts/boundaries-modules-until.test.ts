import { describe, expect, test } from "bun:test";

import {
  catalogue,
  declaration,
  F,
  FS_ROW,
  SESSIONS_ROW,
  shim,
} from "../helpers/boundaries-modules-fixture.ts";
import { replaceLine } from "../helpers/boundaries-gate-fixture.ts";
import { check, findingsOf, gateFixtures, update } from "../helpers/boundaries-gate.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const { treeOf, copyOf } = gateFixtures(tempDirs());

const SESSIONS_JSON = "src/core/sessions/module.json";
const OPEN = "src/core/sessions/open.ts";
const SHIM = "core/loose/old.ts";

const CLAIMED = "this file is claimed into this module";
const STORE_CLAIMS = "core/store claims this file and the import uses its door";
const REMOVED = "the import is removed";
const ANY_CLAIMS = "a module claims this file and the import uses its door";
const FORMS = [CLAIMED, STORE_CLAIMS, REMOVED, ANY_CLAIMS] as const;

/**
 * The catalogue of the tests, in planned order: `core/early` (host) and
 * `core/store` (storage) before `core/sessions` (domain), which is fed by
 * `core/claimed`, and `core/web` (host) after it. `core/loose` is planned
 * for no module; the flat-root file `core/flatshim.ts` is matched by a
 * group of `core/store`.
 */
const CATALOGUE = catalogue(
  FS_ROW,
  { name: "core/early", layer: "host" },
  { name: "core/store", layer: "storage", groups: ["core/flatshim.ts"] },
  { ...SESSIONS_ROW, units: ["core/claimed"] },
  { name: "core/web", layer: "host" },
);

/** The four kinds of target, each with the one form it takes. */
const TARGETS: ReadonlyArray<readonly [string, string, (typeof FORMS)[number]]> = [
  ["a file planned into the module", "core/claimed/x.ts", CLAIMED],
  ["a file of a module it may import by layers and order", "core/store/x.ts", STORE_CLAIMS],
  ["a file of a module after it in catalogue order", "core/web/x.ts", REMOVED],
  ["a file planned for no module", "core/loose/x.ts", ANY_CLAIMS],
];

const TARGET_FILES: Readonly<Record<string, string>> = Object.fromEntries(
  [
    "core/claimed/x.ts",
    "core/store/x.ts",
    "core/web/x.ts",
    "core/loose/x.ts",
    "core/early/x.ts",
  ].map((path) => [`src/${path}`, `export const x = 1;\n`]),
);

/** F with the catalogue above, where `open.ts` imports `imports` under the condition `until`. */
function excepting(imports: string, until: string, more: Record<string, string> = {}): string {
  return treeOf({
    ...F,
    ...TARGET_FILES,
    "docs/module-catalogue.json": CATALOGUE,
    [OPEN]: `import { read } from "../fs/index.ts";\nimport { x } from "../../${imports}";\nexport const open = (): number => read() + x;\n`,
    [SESSIONS_JSON]: declaration("domain", ["core/fs"], { exceptions: [{ imports, until }] }),
    ...more,
  });
}

function formFindings(root: string, base?: string): string[] {
  return findingsOf(check(root, base), "forbidden", "M1");
}

/** The finding of an entry of the sessions declaration whose condition is not `expected`. */
function wrongForm(imports: string, expected: string): string {
  return `forbidden M1 ${SESSIONS_JSON} -> ${imports}: until must read "${expected}"`;
}

describe("the form of the condition follows the target (rule M1)", () => {
  for (const [name, imports, form] of TARGETS) {
    test(`${name} takes "${form}" and no other form`, () => {
      expect(formFindings(excepting(imports, form))).toEqual([]);
      for (const other of FORMS.filter((candidate) => candidate !== form)) {
        expect(formFindings(excepting(imports, other))).toEqual([wrongForm(imports, form)]);
      }
    });
  }

  test("a module before it in order whose layer it may not import gives the removal", () => {
    expect(formFindings(excepting("core/early/x.ts", REMOVED))).toEqual([]);
    expect(formFindings(excepting("core/early/x.ts", ANY_CLAIMS))).toEqual([
      wrongForm("core/early/x.ts", REMOVED),
    ]);
  });

  test("a wrong owner names the declaration, the file and the expected form", () => {
    const wrong = "core/web claims this file and the import uses its door";
    expect(formFindings(excepting("core/store/x.ts", wrong))).toEqual([
      wrongForm("core/store/x.ts", STORE_CLAIMS),
    ]);
  });

  test("an entry whose owner is declared without the file stays valid", () => {
    const root = excepting("core/store/x.ts", STORE_CLAIMS, {
      "docs/module-catalogue.json": catalogue(
        FS_ROW,
        { name: "core/early", layer: "host" },
        { name: "core/store", layer: "storage", units: ["core/storeold"] },
        { ...SESSIONS_ROW, units: ["core/claimed"] },
        { name: "core/web", layer: "host" },
      ),
      "src/core/store/module.json": declaration("storage"),
      "src/core/store/index.ts": `export { y } from "./y.ts";\n`,
      "src/core/store/y.ts": `export const y = 1;\n`,
      "src/core/store/x.ts": "",
      "src/core/storeold/x.ts": `export const x = 1;\n`,
      [OPEN]: `import { read } from "../fs/index.ts";\nimport { x } from "../storeold/x.ts";\nexport const open = (): number => read() + x;\n`,
      [SESSIONS_JSON]: declaration("domain", ["core/fs"], {
        exceptions: [{ imports: "core/storeold/x.ts", until: STORE_CLAIMS }],
      }),
    });
    expect(formFindings(root)).toEqual([]);
  });
});

describe("a shim takes the form of its target", () => {
  for (const [name, target, form] of TARGETS) {
    test(`a shim forwarding to ${name}`, () => {
      const more = { [`src/${SHIM}`]: shim(`../../${target}`) };
      expect(formFindings(excepting(SHIM, form, more))).toEqual([]);
      const other = FORMS.find((candidate) => candidate !== form)!;
      expect(formFindings(excepting(SHIM, other, more))).toEqual([wrongForm(SHIM, form)]);
    });
  }

  test("a flat-root shim that a group of another row matches is read through its target", () => {
    const more = { "src/core/flatshim.ts": shim("./web/x.ts") };
    expect(formFindings(excepting("core/flatshim.ts", REMOVED, more))).toEqual([]);
    expect(formFindings(excepting("core/flatshim.ts", STORE_CLAIMS, more))).toEqual([
      wrongForm("core/flatshim.ts", REMOVED),
    ]);
  });
});

describe("what the form check leaves alone", () => {
  test("an entry M2 refuses gets no form finding", () => {
    const root = treeOf({
      ...F,
      "docs/module-catalogue.json": CATALOGUE,
      [SESSIONS_JSON]: declaration("domain", ["core/fs"], {
        exceptions: [
          { imports: "core/fs/read.ts", until: "x" },
          { imports: "core/nothing.ts", until: "x" },
        ],
      }),
    });
    const result = check(root);
    expect(findingsOf(result, "forbidden", "M1")).toEqual([]);
    expect(findingsOf(result, "forbidden", "M2")).toEqual([
      `forbidden M2 ${SESSIONS_JSON} -> core/fs/read.ts: the exception names a file of a declared module`,
      `forbidden M2 ${SESSIONS_JSON} -> core/nothing.ts: the exception names no source file`,
    ]);
  });

  test("a declaration with a defect of form keeps exactly its own findings", () => {
    const root = treeOf({
      ...F,
      ...TARGET_FILES,
      "docs/module-catalogue.json": CATALOGUE,
      [SESSIONS_JSON]: declaration("domain", ["core/fs"], {
        exceptions: [
          { imports: "core/web/x.ts", until: "x" },
          { imports: "core/store/x.ts", until: "x" },
        ],
      }),
    });
    expect(formFindings(root)).toEqual([
      `forbidden M1 ${SESSIONS_JSON}: exceptions is not sorted by imports, each once`,
    ]);
  });
});

/** A recorded tree whose sessions declaration carries a shim and a removal. */
function carrying(): string {
  const root = excepting("core/web/x.ts", REMOVED, {
    [`src/${SHIM}`]: shim("../../core/loose/x.ts"),
    [OPEN]: `import { read } from "../fs/index.ts";\nimport { x } from "../loose/old.ts";\nimport { x as y } from "../web/x.ts";\nexport const open = (): number => read() + x + y;\n`,
    [SESSIONS_JSON]: declaration("domain", ["core/fs"], {
      exceptions: [
        { imports: SHIM, until: ANY_CLAIMS },
        { imports: "core/web/x.ts", until: REMOVED },
      ],
    }),
  });
  expect(update(root).code).toBe(0);
  return root;
}

describe("what a declaring change may carry", () => {
  test("a module the base does not record gives a finding for a shim and for a removal", () => {
    const root = carrying();
    const base = copyOf(root);
    replaceLine(base, "boundaries/recorded.txt", "module core/sessions", null);
    expect(formFindings(root, base)).toEqual([
      `forbidden M1 ${SESSIONS_JSON} -> ${SHIM}: a declaring change carries no entry that names a shim`,
      `forbidden M1 ${SESSIONS_JSON} -> core/web/x.ts: a declaring change carries no entry whose import is removed`,
    ]);
  });

  test("a module the base records keeps both entries", () => {
    const root = carrying();
    expect(formFindings(root, copyOf(root))).toEqual([]);
    expect(formFindings(root)).toEqual([]);
  });
});
