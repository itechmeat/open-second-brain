import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The preload that `writeEditPreload` copies beside a JSON config file. It
 * replaces the text `from` by `to` in the one source file whose path ends in
 * `file`, as the child process loads it. A child that loads a file without the
 * text ends with an error instead of passing.
 */
interface EditPreloadConfig {
  readonly file: string;
  readonly from: string;
  readonly to: string;
}

const CONFIG_SUFFIX = ".json";

const config = JSON.parse(
  readFileSync(`${fileURLToPath(import.meta.url)}${CONFIG_SUFFIX}`, "utf8"),
) as EditPreloadConfig;

const filter = `${config.file.split("/").map(escaped).join("[\\\\/]")}$`;

Bun.plugin({
  name: "edit",
  setup(build) {
    build.onLoad({ filter: new RegExp(filter) }, ({ path }) => {
      const text = readFileSync(path, "utf8");
      if (!text.includes(config.from)) throw new Error("the edited line changed");
      return { loader: "ts", contents: text.replace(config.from, () => config.to) };
    });
  },
});

function escaped(part: string): string {
  return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
