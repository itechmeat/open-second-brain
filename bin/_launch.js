import {
  accessSync,
  existsSync,
  constants as fsConstants,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { constants as osConstants } from "node:os";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(realpathSync(fileURLToPath(import.meta.url)));
const root = dirname(here);
const manifest = JSON.parse(readFileSync(resolve(root, "package.json"), "utf8"));

function minimumBun() {
  const match = String(manifest.engines?.bun ?? "").match(/(\d+\.\d+\.\d+)/);
  if (!match) throw new Error("package.json engines.bun must declare a minimum version");
  return match[1];
}

function versionParts(value) {
  return value.split(".").map((part) => Number.parseInt(part, 10) || 0);
}

function olderThan(actual, required) {
  const a = versionParts(actual);
  const b = versionParts(required);
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

// The files Bun would read from the folder a command starts in, each replaced
// by an empty one (scripts/_bun-precheck.sh says why).
const none =
  process.platform === "win32" ? resolve(root, "scripts", "_empty-settings") : "/dev/null";
const bunFlags = [
  "--no-install",
  `--config=${none}`,
  `--env-file=${none}`,
  `--tsconfig-override=${none}`,
];

// What an absent switch means, and a value that is no word (MCP_SHARED_SERVER
// in src/core/text/shared-names.ts).
const SHARED_SERVER_DEFAULT = false;

/** Whether the switch is on: `onOffWord` in src/core/text/shared-names.ts, for the variable alone. */
function sharedServerWanted() {
  const raw = process.env.OPEN_SECOND_BRAIN_SHARED_SERVER ?? "";
  const word = /^[ \t]*([a-z0-9]+)[ \t]*$/i.exec(raw)?.[1]?.toLowerCase();
  if (["on", "1", "true", "yes"].includes(word)) return true;
  if (["off", "0", "false", "no"].includes(word)) return false;
  return SHARED_SERVER_DEFAULT;
}

/**
 * What scripts/_shared-forward.sh does for a checkout, with the words after
 * `o2b`: the native forwarder of this platform when the switch is on, the
 * words are a session's and the program is in the package, else null. With
 * the switch on, `env` is made fit for a start of the shared process itself.
 * tests/scripts/shared-switch.test.ts holds the two to one table. A start for
 * a check of the connection joins and starts nothing (CONNECTION_CHECK_ENV in
 * src/core/runtime/connection-context.ts).
 */
function sharedForwarder(words, env) {
  if (!sharedServerWanted() || process.env.OPEN_SECOND_BRAIN_CONNECTION_CHECK === "1") return null;
  const [verb, second, third] = words;
  if (
    (words.length === 3 && verb === "brain" && second === "pulse" && third === "watch") ||
    (verb === "mcp" && second === "shared" && third === "serve")
  ) {
    env.BUN_GC_TIMER_DISABLE = "1";
    return null;
  }
  if (verb !== "mcp" || ["token", "shared", "http"].includes(second)) return null;
  const apart = ["--probe", "--transport=http", "-h", "--help"];
  const own = words.some(
    (word, at) =>
      at > 0 && (apart.includes(word) || (word === "http" && words[at - 1] === "--transport")),
  );
  if (own) return null;
  const program = resolve(
    root,
    "native",
    "forward",
    "bin",
    `${process.platform}-${process.arch}`,
    process.platform === "win32" ? "o2b-forward.exe" : "o2b-forward",
  );
  try {
    accessSync(program, fsConstants.X_OK);
    return program;
  } catch {
    return null; // none for this platform: a server of the session's own
  }
}

/**
 * Become the forwarder, so that no runtime stays beside it for the length of
 * the session. Returns where the system or the runtime cannot do that; the
 * forwarder then runs as a child. The runtime calls it experimental.
 */
function becomeForwarder(argv, env) {
  if (process.platform === "win32" || typeof process.execve !== "function") return;
  try {
    process.execve(argv[0], argv, env);
  } catch {
    // Nothing was replaced: this process goes on.
  }
}

function macosEnvironment(env, command) {
  if (command !== "o2b" && command !== "o2b-mcp") return env;
  const platform = env.O2B_MACOS_FORCE_PLATFORM || process.platform;
  if (platform !== "Darwin" && platform !== "darwin") return env;
  if (Object.hasOwn(env, "DYLD_LIBRARY_PATH")) return env;
  const candidates = env.O2B_MACOS_SQLITE_PREFIXES_OVERRIDE
    ? env.O2B_MACOS_SQLITE_PREFIXES_OVERRIDE.split(":")
    : ["/opt/homebrew/opt/sqlite/lib", "/usr/local/opt/sqlite/lib"];
  const found = candidates.find((candidate) => {
    try {
      return statSync(candidate).isDirectory();
    } catch {
      return false;
    }
  });
  if (found) env.DYLD_LIBRARY_PATH = found;
  return env;
}

export function launch(command, args = process.argv.slice(2)) {
  const hook = command === "o2b-hook";
  let required;
  try {
    required = minimumBun();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = hook ? 0 : 1;
    return;
  }
  if (olderThan(Bun.version, required)) {
    process.stderr.write(`Open Second Brain requires Bun ${required} or newer\n`);
    process.exitCode = hook ? 0 : 1;
    return;
  }

  const env = macosEnvironment({ ...process.env }, command);
  let forwarder = null;
  let entry;
  let childArgs;
  if (hook) {
    const name = args[0];
    if (!name) {
      process.stderr.write("Open Second Brain hook requires a hook name\n");
      process.exitCode = 0;
      return;
    }
    entry = resolve(root, "hooks", `${name}.ts`);
    const hookRelative = relative(resolve(root, "hooks"), entry);
    if (hookRelative.startsWith("..") || isAbsolute(hookRelative) || !existsSync(entry)) {
      process.stderr.write(`Open Second Brain hook not found: ${name}\n`);
      process.exitCode = 0;
      return;
    }
    childArgs = ["run", ...bunFlags, entry, ...args.slice(1)];
  } else {
    const commandEntries = {
      o2b: ["src/cli/main.ts"],
      "o2b-mcp": ["src/cli/main.ts", "mcp"],
    };
    const prefix = commandEntries[command];
    if (!prefix) {
      process.stderr.write(`Open Second Brain unknown launcher: ${command}\n`);
      process.exitCode = 1;
      return;
    }
    const words = [...prefix.slice(1), ...args];
    childArgs = ["run", ...bunFlags, resolve(root, prefix[0]), ...words];
    const program = sharedForwarder(words, env);
    if (program !== null) forwarder = [program, root, process.execPath, ...words];
  }

  const start = (argv) =>
    Bun.spawn(argv, { env, stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  let child;
  if (forwarder !== null) {
    becomeForwarder(forwarder, env);
    try {
      child = start(forwarder);
    } catch (error) {
      // A program this machine cannot run.
      process.stderr.write(
        `o2b mcp: the forwarder does not start (${error.message}); ` +
          "continuing with a server of this session's own\n",
      );
    }
  }
  try {
    child ??= start([process.execPath, ...childArgs]);
  } catch (error) {
    process.stderr.write(
      `Open Second Brain ${hook ? "hook" : "command"} failed to start: ${error.message}\n`,
    );
    process.exitCode = hook ? 0 : 1;
    return;
  }

  let signalStatus;
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {
      signalStatus ??= hook ? 0 : 128 + osConstants.signals[signal];
      process.exitCode = signalStatus;
      try {
        child.kill(signal);
      } catch {
        // The child may have exited while the signal was being delivered.
      }
    });
  }
  child.exited
    .then((code) => {
      if (signalStatus !== undefined) {
        process.exitCode = signalStatus;
      } else if (hook && code !== 0) {
        process.stderr.write(`Open Second Brain hook exited with code ${code}\n`);
        process.exitCode = 0;
      } else {
        process.exitCode = code;
      }
    })
    .catch((error) => {
      process.stderr.write(
        `Open Second Brain ${hook ? "hook" : "command"} failed: ${error.message}\n`,
      );
      process.exitCode = hook ? 0 : 1;
    });
}
