/**
 * The texts of the declarations and of the module catalogue after a
 * `--by-load-points` run: the `allow` and `exceptions` lists the run
 * computed, with every other field as it stands. The formatter lays the
 * JSON files out afterwards.
 */

import type { DeclarationFields } from "../boundaries/declarations.ts";

const INDENT = 2;
const ROWS_HEADING = "## Modules";

function jsonText(value: unknown): string {
  return `${JSON.stringify(value, null, INDENT)}\n`;
}

/** The text of a `module.json` with the lists of `fields`. */
export function declarationText(text: string, fields: DeclarationFields): string {
  const value = JSON.parse(text) as Record<string, unknown>;
  value["allow"] = fields.allow;
  if ("exceptions" in value) {
    if (fields.exceptions.length > 0) value["exceptions"] = fields.exceptions;
    else delete value["exceptions"];
  }
  return jsonText(value);
}

/** One changed row of the catalogue: its `allow` and the dependencies it still intends. */
export interface CatalogueLists {
  readonly allow: ReadonlyArray<string>;
  readonly intended: ReadonlyArray<string>;
}

/** The catalogue with the new `allow` lists; an entry that arrives there leaves `intended`. */
export function catalogueWithAllow(
  text: string,
  allows: ReadonlyMap<string, ReadonlyArray<string>>,
): { readonly text: string; readonly rows: ReadonlyMap<string, CatalogueLists> } {
  const value = JSON.parse(text) as { modules: Array<Record<string, unknown>> };
  const rows = new Map<string, CatalogueLists>();
  for (const row of value.modules) {
    const name = row["name"] as string;
    const allow = allows.get(name);
    if (allow === undefined) continue;
    row["allow"] = allow;
    const listed = (row["intended"] as string[] | undefined) ?? [];
    const intended = listed.filter((entry) => !allow.includes(entry));
    if (intended.length > 0) row["intended"] = intended;
    else delete row["intended"];
    rows.set(name, { allow, intended });
  }
  return { text: jsonText(value), rows };
}

function namesText(names: ReadonlyArray<string>): string {
  return names.length === 0 ? "nothing" : names.map((name) => `\`${name}\``).join(", ");
}

/** The catalogue page with the last cell of each row whose modules differ from `rows`. */
export function markdownWithAllow(text: string, rows: ReadonlyMap<string, CatalogueLists>): string {
  let inTable = false;
  return text
    .split("\n")
    .map((line) => {
      if (line.startsWith("## ")) inTable = line.trimEnd() === ROWS_HEADING;
      const name = inTable ? /^\| `([^`]+)` \|/.exec(line)?.[1] : undefined;
      const row = name === undefined ? undefined : rows.get(name);
      if (row === undefined) return line;
      const cells = line.split(" | ");
      const [allowed] = cells
        .at(-1)!
        .replace(/ \|\s*$/, "")
        .split("; intended: ");
      if (allowed === namesText(row.allow)) return line;
      const intended = row.intended.length > 0 ? `; intended: ${namesText(row.intended)}` : "";
      return [...cells.slice(0, -1), `${namesText(row.allow)}${intended} |`].join(" | ");
    })
    .join("\n");
}
