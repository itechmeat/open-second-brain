import { writeFileSync } from "node:fs";

/**
 * Write to `path` a preload for a child process that replaces the text `from`
 * by `to` in the one source file whose path ends in `file`, as that child
 * loads it: a composition fault, with nothing on disk changed. A child that
 * loads a file without the text ends with an error instead of passing.
 */
export function writeEditPreload(path: string, file: string, from: string, to: string): string {
  const filter = `${file.split("/").map(escaped).join("[\\\\/]")}$`;
  writeFileSync(
    path,
    `import { readFileSync } from "node:fs";
Bun.plugin({ name: "edit", setup(build) {
  build.onLoad({ filter: new RegExp(${JSON.stringify(filter)}) }, ({ path }) => {
    const text = readFileSync(path, "utf8");
    if (!text.includes(${JSON.stringify(from)})) throw new Error("the edited line changed");
    return { loader: "ts", contents: text.replace(${JSON.stringify(from)}, () => ${JSON.stringify(to)}) };
  });
} });
`,
  );
  return path;
}

function escaped(part: string): string {
  return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
