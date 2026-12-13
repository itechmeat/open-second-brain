/**
 * The starting tree F of the tests of declared modules: two declared
 * modules, `core/fs` (kernel) and `core/sessions` (domain, allowed to
 * import `core/fs`), each with a valid door and inner files, catalogue
 * rows that agree, one file of an undeclared unit, a flat-root file
 * with its L4 entry and one test under `tests/` that imports a door.
 */

export interface Row {
  readonly name: string;
  readonly layer: string;
  readonly tier?: number;
  readonly units?: ReadonlyArray<string>;
  readonly groups?: ReadonlyArray<string>;
  readonly allow?: ReadonlyArray<string>;
}

/** The text of a catalogue of `rows`. */
export function catalogue(...rows: ReadonlyArray<Row>): string {
  return `${JSON.stringify({
    modules: rows.map((row) => ({
      name: row.name,
      layer: row.layer,
      tier: row.tier ?? 1,
      units: row.units ?? [],
      groups: row.groups ?? [],
      hypothesis: false,
      allow: row.allow ?? [],
    })),
  })}\n`;
}

/** The text of a declaration. */
export function declaration(
  layer: string,
  allow: ReadonlyArray<string> = [],
  more: Record<string, unknown> = {},
  tier = 1,
): string {
  return `${JSON.stringify({ layer, tier, allow, ...more })}\n`;
}

export const FS_ROW: Row = { name: "core/fs", layer: "kernel" };
export const SESSIONS_ROW: Row = { name: "core/sessions", layer: "domain", allow: ["core/fs"] };

export const F: Readonly<Record<string, string>> = {
  "docs/module-catalogue.json": catalogue(FS_ROW, SESSIONS_ROW),
  "src/core/fs/module.json": declaration("kernel"),
  "src/core/fs/index.ts": `export { read } from "./read.ts";\nexport type { Handle } from "./handle.ts";\n`,
  "src/core/fs/read.ts": `export function read(): number {\n  return 1;\n}\n`,
  "src/core/fs/handle.ts": `export interface Handle {\n  readonly id: number;\n}\n`,
  "src/core/sessions/module.json": declaration("domain", ["core/fs"]),
  "src/core/sessions/index.ts": `export { open } from "./open.ts";\n`,
  "src/core/sessions/open.ts": `import { read } from "../fs/index.ts";\nexport const open = (): number => read();\n`,
  "src/core/loose/a.ts": `export const loose = 1;\n`,
  "src/core/flat.ts": `export const flat = 1;\n`,
  "tests/fs.test.ts": `import { read } from "../src/core/fs/index.ts";\nexport const t = read;\n`,
};

/** F with `changes` applied: a text replaces or adds a file, `null` drops it. */
export function withF(changes: Record<string, string | null>): Record<string, string> {
  const files: Record<string, string> = { ...F };
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) delete files[path];
    else files[path] = text;
  }
  return files;
}

/** The text of a shim that forwards to `target`. */
export function shim(target: string, withDefault = false): string {
  const lines = [
    "// relocation-shim: remove when every importer imports the new path",
    `export * from "${target}";`,
  ];
  if (withDefault) lines.push(`export { default } from "${target}";`);
  return `${lines.join("\n")}\n`;
}
