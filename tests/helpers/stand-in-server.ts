/**
 * A folder with a program named `o2b` that is the small tool server of
 * `tests/core/install/fixtures/wire-server.ts`: put first on the search path,
 * it is what a registration starts.
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { WireServerScript } from "../core/install/fixtures/wire-server.ts";
import { IS_WINDOWS } from "./platform.ts";

const SERVER = join(import.meta.dir, "..", "core", "install", "fixtures", "wire-server.ts");

/** Write the program into `folder`, which is made, and return the folder. */
export function standInServer(folder: string, script: WireServerScript): string {
  mkdirSync(folder, { recursive: true });
  const main = join(folder, "server.ts");
  const text = `import { serve } from ${JSON.stringify(SERVER)};\nserve(${JSON.stringify(script)});\n`;
  writeFileSync(main, text);
  if (IS_WINDOWS) {
    writeFileSync(join(folder, "o2b.cmd"), `@"${process.execPath}" "${main}"\r\n`);
  } else {
    const program = join(folder, "o2b");
    writeFileSync(program, `#!/bin/sh\nexec '${process.execPath}' '${main}'\n`);
    chmodSync(program, 0o755);
  }
  return folder;
}
