/**
 * Production owner protection is the host restriction and nothing else.
 *
 * The custody files of the secrets subject take the Windows owner-only
 * restriction as an input (`OwnerProtection`), supplied by host or entry
 * code. The type carries a brand with no value and no exported name, so
 * a plain function, a no-op included, does not type-check as one: the
 * one value of the type is `restrictToOwner`, branded by a single cast
 * where it is defined (`src/core/runtime/owner-acl.ts`), and every other
 * supply forwards a value it received.
 *
 * The census: in the published and shipped code (`src/`, `hooks/`,
 * `scripts/`, `plugins/opencode/`) that cast is the only one naming the
 * type, the brand is declared once, and no line that hands a protection
 * on erases its type with a cast. Tests may brand stand-ins; production
 * code may not.
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const REPO = join(import.meta.dir, "..", "..", "..");

/** The roots of the code that runs in production. */
const ROOTS = ["src", "hooks", "scripts", "plugins/opencode"] as const;

/** Where the restriction is defined and branded. */
const HOST_RESTRICTION = "src/core/runtime/owner-acl.ts";

/** Where the type and its brand are declared. */
const DECLARATION = "src/core/brain/secrets/owner-protection.ts";

function sourceFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") continue;
        walk(path);
      } else if (entry.name.endsWith(".ts")) {
        out.push(relative(REPO, path).split(sep).join("/"));
      }
    }
  };
  walk(join(REPO, root));
  return out.toSorted();
}

const FILES = ROOTS.flatMap(sourceFiles).map((path) => ({
  path,
  lines: readFileSync(join(REPO, path), "utf8").split("\n"),
}));

/** `path:line` of every line matching `pattern`. */
function sitesOf(pattern: RegExp): string[] {
  const out: string[] = [];
  for (const { path, lines } of FILES) {
    lines.forEach((line, index) => {
      if (pattern.test(line)) out.push(`${path}:${index + 1}`);
    });
  }
  return out;
}

describe("owner protection census", () => {
  test("the census reads the production roots", () => {
    expect(FILES.some(({ path }) => path === HOST_RESTRICTION)).toBe(true);
    expect(FILES.some(({ path }) => path === DECLARATION)).toBe(true);
  });

  test("the only cast to the protection type brands the host restriction", () => {
    const casts = sitesOf(/\bas\s+OwnerProtection\b|<OwnerProtection>/);
    expect(casts.map((site) => site.replace(/:\d+$/, ""))).toEqual([HOST_RESTRICTION]);
    const host = FILES.find(({ path }) => path === HOST_RESTRICTION)!;
    expect(
      host.lines.some((line) =>
        /^export const restrictToOwner = \w+ as OwnerProtection;$/.test(line),
      ),
    ).toBe(true);
  });

  test("the brand is declared once, where the type is", () => {
    const declarations = sitesOf(/\bunique symbol\b/).filter((site) =>
      FILES.find(({ path }) => site.startsWith(`${path}:`))!
        .lines.join("\n")
        .includes("ownerOnlyRestriction"),
    );
    expect(declarations.map((site) => site.replace(/:\d+$/, ""))).toEqual([DECLARATION]);
  });

  test("no line that hands a protection on erases its type", () => {
    const erased = sitesOf(
      /(protectToOwner|ownerProtection|OwnerProtection|restrictToOwner)[^\n]*\bas\s+(never|any|unknown)\b|\bas\s+(never|any|unknown)\b[^\n]*(protectToOwner|ownerProtection|OwnerProtection)/,
    );
    expect(erased).toEqual([]);
  });
});
