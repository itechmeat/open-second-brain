/**
 * What a launch or a file system operation can observe, once its values
 * are resolved: the repository prefixes it can read, the repository
 * entries it starts, or a launch whose program or target cannot be
 * bounded.
 */

import { isPlainCode } from "./plain-code.ts";
import { applyOp, asRepoPath, isExactPath, knownPrefix, UNKNOWN, type Value } from "./values.ts";

/** What `resolveValue` needs to follow an imported constant. */
export interface ValueLookup {
  parsedTarget(from: string, spec: string): string | null;
  exportedValue(file: string, name: string): Value | undefined;
  /** The file and local name of the function an export name stands for. */
  exportedFunction(file: string, name: string): { file: string; name: string } | null;
  returnValue(file: string, name: string): Value | undefined;
}

/** Programs that run code they are given: a repository entry, a test run or arbitrary text. */
const INTERPRETERS: ReadonlySet<string> = new Set([
  "bun",
  "bunx",
  "node",
  "npx",
  "deno",
  "tsx",
  "ts-node",
  "bun.exe",
  "node.exe",
]);
const SHELLS: ReadonlySet<string> = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "ksh",
  "fish",
  "cmd",
  "cmd.exe",
  "powershell",
  "powershell.exe",
  "pwsh",
  "pwsh.exe",
  "/bin/sh",
  "/bin/bash",
  "/usr/bin/env",
  "env",
  "xargs",
  "sudo",
  "nohup",
  "timeout",
  "nice",
  "start",
]);
/** Interpreter flags whose next argument is code or a file the interpreter runs. */
const CODE_FLAGS: ReadonlySet<string> = new Set(["-e", "--eval", "-p", "--print"]);
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  "--cwd",
  "--config",
  "-c",
  "--env-file",
  "--tsconfig-override",
  "--define",
  "-d",
  "--loader",
  "-l",
  "--conditions",
]);
const PRELOAD_FLAGS: ReadonlySet<string> = new Set(["--preload", "-r", "--require", "--import"]);
const SHELL_META = /[;&|`$<>(){}\n*?]/;

const EXPORT_DEPTH = 6;

/** Replace imported constants by their exported values, as far as they can be followed. */
export function resolveValue(lookup: ValueLookup, file: string, value: Value, depth = 0): Value {
  switch (value.t) {
    case "call": {
      if (depth >= EXPORT_DEPTH) return UNKNOWN;
      let to: string | null = file;
      let name = value.name;
      if (value.spec !== null) {
        to = lookup.parsedTarget(file, value.spec);
        if (to === null) return UNKNOWN;
        const forwarded = lookup.exportedFunction(to, name);
        if (forwarded === null) return UNKNOWN;
        to = forwarded.file;
        name = forwarded.name;
      }
      const returned = lookup.returnValue(to, name);
      if (returned === undefined) return UNKNOWN;
      const args = value.args.map((arg) => resolveValue(lookup, file, arg, depth + 1));
      return resolveValue(lookup, to, substitute(returned, name, args), depth + 1);
    }
    case "import": {
      if (depth >= EXPORT_DEPTH) return UNKNOWN;
      const to = lookup.parsedTarget(file, value.spec);
      if (to === null) return UNKNOWN;
      const exported = lookup.exportedValue(to, value.name);
      return exported === undefined ? UNKNOWN : resolveValue(lookup, to, exported, depth + 1);
    }
    case "arr":
      return {
        t: "arr",
        items: value.items.map((item) => resolveValue(lookup, file, item, depth)),
        rest: value.rest === null ? null : resolveValue(lookup, file, value.rest, depth),
      };
    case "alt":
      return { t: "alt", vs: value.vs.map((one) => resolveValue(lookup, file, one, depth)) };
    case "op":
      return applyOp(
        value.op,
        value.parts.map((part) => resolveValue(lookup, file, part, depth)),
      );
    default:
      return value;
  }
}

/**
 * Bind the parameters of `fn` to `args` (resolved by `resolve` in the
 * caller's file), or to unknown when `args` is `null`.
 */
export function substitute(
  value: Value,
  fn: string,
  args: ReadonlyArray<Value> | null,
  resolve: (v: Value) => Value = (v) => v,
): Value {
  switch (value.t) {
    case "param":
      if (value.fn !== fn || args === null) return UNKNOWN;
      return resolve(args[value.i] ?? UNKNOWN);
    case "arr": {
      const items: Value[] = [];
      let rest: Value | null = null;
      for (const item of value.items) items.push(substitute(item, fn, args, resolve));
      if (value.rest !== null) {
        const bound = substitute(value.rest, fn, args, resolve);
        if (bound.t === "arr") {
          items.push(...bound.items);
          rest = bound.rest;
        } else {
          rest = bound;
        }
      }
      return { t: "arr", items, rest };
    }
    case "alt":
      return { t: "alt", vs: value.vs.map((one) => substitute(one, fn, args, resolve)) };
    case "op":
      return applyOp(
        value.op,
        value.parts.map((part) => substitute(part, fn, args, resolve)),
      );
    case "call":
      return {
        t: "call",
        spec: value.spec,
        name: value.name,
        args: value.args.map((arg) => substitute(arg, fn, args, resolve)),
      };
    default:
      return value;
  }
}

/** The repository prefixes a resolved path value can name; `""` is the whole repository. */
export function prefixesOf(value: Value): string[] {
  const repo = asRepoPath(value);
  if (repo.t === "repo") return [knownPrefix(repo)];
  if (repo.t === "alt") return [...new Set(repo.vs.flatMap(prefixesOf))];
  return [];
}

export interface LaunchClass {
  /** Repository prefixes the launched process can read through its arguments or directory. */
  readonly observes: ReadonlyArray<string>;
  /** Repository entries an interpreter is proven to start. */
  readonly entries: ReadonlyArray<string>;
  /** Why the launch cannot be bounded, and whether it can run or inspect tests. */
  readonly broad: { readonly testCapable: boolean; readonly detail: string } | null;
}

function broad(detail: string, observes: string[] = []): LaunchClass {
  return { observes, entries: [], broad: { testCapable: true, detail } };
}

function programName(value: Value): string | null {
  if (value.t === "bin") return value.name;
  if (value.t !== "str") return null;
  const base = value.v.split(/[\\/]/).pop() ?? value.v;
  return value.v.includes("/") || value.v.includes("\\")
    ? SHELLS.has(value.v)
      ? value.v
      : base
    : value.v;
}

/** The directory a launch runs in: the repository root when none is given. */
function cwdPrefixes(cwd: Value | null): string[] {
  if (cwd === null) return [""];
  if (cwd.t === "unknown" || cwd.t === "param" || cwd.t === "import") return [""];
  return prefixesOf(cwd);
}

/**
 * Words whose presence in a script's fixed text means it can start code
 * of its own choosing, name the repository's code or tests, or evaluate
 * text it is handed.
 */
const SCRIPT_RISK =
  /\b(?:bun|bunx|node|npx|deno|tsx|python\d*|py|uv|uvx|pwsh|powershell|bash|sh|zsh|cmd|start-process|invoke-expression|iex|invoke-command|eval|exec|source|test|tests|src)\b|\.(?:ts|js|mjs|cjs|ps1|sh|bat|cmd)\b/i;

/** Whether a fixed fragment leaves a command substitution open across the hole after it. */
function opensSubstitution(fragment: string): boolean {
  return (
    fragment.lastIndexOf("$(") > fragment.lastIndexOf(")") ||
    (fragment.split("`").length - 1) % 2 === 1
  );
}

/**
 * Whether every argument of a shell is fixed script text, or such text
 * with holes, whose fixed part starts no code and names no repository
 * code: data interpolated into a fixed command.
 */
function boundedScript(args: ReadonlyArray<Value>, rest: Value | null): boolean {
  if (rest !== null) return false;
  for (const arg of args) {
    if (arg.t === "str") {
      if (SCRIPT_RISK.test(arg.v)) return false;
    } else if (arg.t === "text") {
      if (arg.fixed.some((fragment) => SCRIPT_RISK.test(fragment) || opensSubstitution(fragment)))
        return false;
    } else {
      return false;
    }
  }
  return true;
}

/**
 * A program that runs no repository code reads the repository only
 * through the paths it is given: its repository-valued arguments and an
 * explicit repository directory. A value this pass cannot follow is an
 * unknown read, treated like an unknown file read.
 */
function externalLaunch(
  args: ReadonlyArray<Value>,
  rest: Value | null,
  cwd: Value | null,
): LaunchClass {
  const observes = [
    ...args.flatMap(argumentPrefixes),
    ...(rest === null ? [] : argumentPrefixes(rest)),
  ];
  if (cwd !== null && cwd.t === "repo") observes.push(...prefixesOf(cwd));
  return { observes, entries: [], broad: null };
}

/**
 * The repository prefixes a program argument names: a repository path
 * value, or literal text shaped like a relative path (no whitespace, not
 * a flag, with a separator or a dot segment). Flags, scripts and other
 * text are not paths.
 */
function argumentPrefixes(value: Value): string[] {
  if (value.t === "str") {
    const v = value.v;
    const pathLike =
      v !== "" &&
      !/\s/.test(v) &&
      !v.startsWith("-") &&
      (/[\\/]/.test(v) || v === "." || v === "..");
    return pathLike ? prefixesOf(value) : [];
  }
  if (value.t === "alt") return [...new Set(value.vs.flatMap(argumentPrefixes))];
  if (value.t === "arr")
    return [
      ...value.items.flatMap(argumentPrefixes),
      ...(value.rest === null ? [] : argumentPrefixes(value.rest)),
    ];
  return prefixesOf(value);
}

/** Whether an argument after fixed code may be a flag that loads or runs more. */
function mayLoad(arg: Value): boolean {
  if (arg.t === "alt") return arg.vs.some(mayLoad);
  if (arg.t === "repo" || arg.t === "nonrepo" || arg.t === "exec") return false;
  if (arg.t !== "str") return true;
  const flag = arg.v.split("=")[0]!;
  return PRELOAD_FLAGS.has(flag) || CODE_FLAGS.has(flag);
}

/** Classify an interpreter launch by its arguments. */
function interpreterLaunch(
  args: ReadonlyArray<Value>,
  rest: Value | null,
  cwd: Value | null,
  detail: string,
): LaunchClass {
  const entries: string[] = [];
  // The entry's own reads are its own sites; the directory adds only an explicit repository one.
  const observes = cwd !== null && cwd.t === "repo" ? prefixesOf(cwd) : [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg.t === "str" && arg.v.startsWith("-")) {
      const flag = arg.v.split("=")[0]!;
      if (CODE_FLAGS.has(flag)) {
        const code = args[i + 1];
        const after = args.slice(i + 2);
        const loadsAfter = rest !== null || after.some(mayLoad);
        return arg.v === flag && code?.t === "str" && !loadsAfter && isPlainCode(code.v)
          ? { ...externalLaunch(after, rest, cwd), entries }
          : broad(`${detail}: interpreter code flag ${flag}`, observes);
      }
      if (PRELOAD_FLAGS.has(flag)) {
        const value = arg.v.includes("=")
          ? ({ t: "str", v: arg.v.slice(arg.v.indexOf("=") + 1) } as Value)
          : args[++i];
        const target = value === undefined ? null : asRepoPath(value);
        if (target === null || target.t !== "repo" || !isExactPath(target))
          return broad(`${detail}: preload ${flag} without a proven file`, observes);
        entries.push(knownPrefix(target));
        continue;
      }
      if (VALUE_FLAGS.has(flag) && !arg.v.includes("=")) i += 1;
      continue;
    }
    if (arg.t === "str" && (arg.v === "run" || arg.v === "--")) continue;
    if (
      arg.t === "str" &&
      (arg.v === "test" ||
        arg.v === "x" ||
        arg.v === "install" ||
        arg.v === "add" ||
        arg.v === "build" ||
        arg.v === "exec" ||
        arg.v === "repl")
    ) {
      return broad(`${detail}: interpreter subcommand ${arg.v}`, observes);
    }
    const target = asRepoPath(arg);
    if (target.t === "repo" && isExactPath(target)) {
      const path = knownPrefix(target);
      if (/\.(?:[cm]?[jt]sx?)$/.test(path)) {
        entries.push(path);
        return { observes, entries, broad: null };
      }
      return broad(`${detail}: interpreter runs ${path}`, observes);
    }
    return broad(`${detail}: interpreter target cannot be proven`, observes);
  }
  if (rest !== null) return broad(`${detail}: interpreter arguments cannot be proven`, observes);
  return { observes, entries, broad: null };
}

/** Classify one launch once its command and directory are resolved. */
export function classifyLaunch(
  form: string,
  command: Value,
  cwd: Value | null,
  detail: string,
): LaunchClass {
  if (form === "alias") return broad(`${detail}: a launcher escapes to another name`);
  if (command.t === "alt") {
    const parts = command.vs.map((one) => classifyLaunch(form, one, cwd, detail));
    const broadPart = parts.find((part) => part.broad !== null);
    return {
      observes: [...new Set(parts.flatMap((part) => part.observes))],
      entries: [...new Set(parts.flatMap((part) => part.entries))],
      broad: broadPart?.broad ?? null,
    };
  }
  if (form === "shell") {
    if (command.t === "text" && boundedScript([command], null))
      return externalLaunch([], null, cwd);
    if (command.t !== "str") return broad(`${detail}: shell command is not literal`);
    const words = command.v.trim().split(/\s+/);
    const first = words[0] ?? "";
    if (
      SHELL_META.test(command.v) ||
      INTERPRETERS.has(first) ||
      SHELLS.has(first) ||
      first === ""
    ) {
      return boundedScript([command], null)
        ? externalLaunch([], null, cwd)
        : broad(`${detail}: shell command can run arbitrary code`);
    }
    return {
      observes: [
        ...cwdPrefixes(cwd),
        ...words
          .slice(1)
          .flatMap((word) => (word.includes("/") ? prefixesOf({ t: "str", v: word }) : [])),
      ],
      entries: [],
      broad: null,
    };
  }
  if (command.t !== "arr") return broad(`${detail}: command is not a literal list`);
  const program = command.items[0];
  if (program === undefined) return broad(`${detail}: program cannot be proven`);
  const args = command.items.slice(1);
  if (program.t === "alt") {
    // One launch per program the value can be, merged as an alternative command is.
    const each: Value[] = program.vs.map((one) => ({ ...command, items: [one, ...args] }));
    return classifyLaunch(form, { t: "alt", vs: each }, cwd, detail);
  }
  if (program.t === "exec") return interpreterLaunch(args, command.rest, cwd, detail);
  if (program.t === "str") {
    const name = programName(program);
    if (name !== null && INTERPRETERS.has(name))
      return interpreterLaunch(args, command.rest, cwd, detail);
    if (name !== null && (SHELLS.has(name) || SHELLS.has(program.v))) {
      return boundedScript(args, command.rest)
        ? externalLaunch(args, command.rest, cwd)
        : broad(`${detail}: shell ${name}`);
    }
    if (program.v.includes("/") || program.v.includes("\\")) {
      const target = asRepoPath(program);
      if (target.t === "repo")
        return broad(`${detail}: runs repository program ${knownPrefix(target)}`);
    }
    return externalLaunch(args, command.rest, cwd);
  }
  if (program.t === "bin") {
    if (INTERPRETERS.has(program.name)) return interpreterLaunch(args, command.rest, cwd, detail);
    if (SHELLS.has(program.name)) {
      return boundedScript(args, command.rest)
        ? externalLaunch(args, command.rest, cwd)
        : broad(`${detail}: shell ${program.name}`);
    }
    return externalLaunch(args, command.rest, cwd);
  }
  if (program.t === "repo")
    return broad(`${detail}: runs repository program ${knownPrefix(program)}`);
  if (program.t === "nonrepo") return externalLaunch(args, command.rest, cwd);
  return broad(`${detail}: program cannot be proven`);
}
