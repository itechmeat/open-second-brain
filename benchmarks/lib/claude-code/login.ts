/**
 * The login of the environment the run is started in. No session sees that
 * folder: each gets one of its own with a copy of what signs it in.
 */
import {
  accessSync,
  chmodSync,
  constants as modes,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { constants, homedir, tmpdir } from "node:os";
import { join } from "node:path";

const TOKENS = ".credentials.json";
const ACCOUNT = ".claude.json";
/** Where the login lies in a place; the name says nothing about the machine. */
export const LOGIN = "/opt/login";

export function loginFolder(env: Readonly<Record<string, string | undefined>> = process.env) {
  return env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude");
}

/** What the host keeps of a login; the other fields are handed on as they are. */
interface SignIn {
  readonly refreshToken?: unknown;
  readonly expiresAt: number;
}

function readSignIn(folder: string): SignIn | null {
  try {
    const { claudeAiOauth: signIn } = JSON.parse(readFileSync(join(folder, TOKENS), "utf8")) as {
      readonly claudeAiOauth?: SignIn;
    };
    return typeof signIn?.expiresAt === "number" ? signIn : null;
  } catch {
    // The fault of a parser may quote the text it was given.
    return null;
  }
}

const minutes = (ms: number): number => Math.ceil(ms / 60_000);

/** Why a session of `seconds` cannot be started with the login in `folder`, or `null`. */
export function loginFault(folder: string, seconds: number): string | null {
  if (!existsSync(join(folder, TOKENS))) return "Claude Code is not logged in here";
  const signIn = readSignIn(folder);
  if (signIn === null) return "the login of Claude Code cannot be read";
  const left = signIn.expiresAt - Date.now();
  if (left > seconds * 1000) return null;
  const state = left > 0 ? `ends in ${minutes(left)} minutes` : "has ended";
  return `the login of Claude Code ${state}, and a session may take ${minutes(seconds * 1000)} minutes; use Claude Code with it until it is renewed`;
}

const COPY = "o2b-benchmark-login-";
/** The folder of the user, or that of the system where it is missing or another user's. */
function copiesFolder(): string {
  const own = process.env["XDG_RUNTIME_DIR"];
  try {
    if (!own) return tmpdir();
    accessSync(own, modes.R_OK | modes.W_OK | modes.X_OK);
    return own;
  } catch {
    return tmpdir();
  }
}
/** The copies of this process. */
const open = new Set<string>();
let watched = false;

/**
 * The token goes first: a session may have made something in the folder
 * that cannot be removed. That stops neither the run nor the other copies.
 */
function remove(folder: string): void {
  open.delete(folder);
  try {
    chmodSync(folder, 0o700);
    rmSync(join(folder, TOKENS), { recursive: true, force: true });
    rmSync(folder, { recursive: true, force: true });
  } catch {
    // The next run tries it again.
  }
}

/** A signal ends a process without its `finally` blocks, so the copies go with the exit. */
function removeAtTheEnd(): void {
  if (watched) return;
  watched = true;
  process.on("exit", () => open.forEach(remove));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => process.exit(128 + constants.signals[signal]));
  }
}

/** Whether a process of the machine has `folder` mounted, or may have it and does not tell. */
function isMounted(folder: string): boolean {
  return readdirSync("/proc").some((pid) => {
    if (!/^\d+$/.test(pid)) return false;
    try {
      return readFileSync(`/proc/${pid}/mountinfo`, "utf8").includes(folder);
    } catch (error) {
      // Any other fault is one of a process that has ended.
      return ["EACCES", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "");
    }
  });
}

/**
 * Removes the copies a killed run of this user left. A copy stays while
 * the run that made it lives, or a session of that run.
 */
export function removeLeftCopies(): void {
  if (process.platform !== "linux") return;
  // A run without a folder of the user put its copies into that of the system.
  const copies = [...new Set([copiesFolder(), tmpdir()])].flatMap((folder) =>
    (existsSync(folder) ? readdirSync(folder) : []).map((name) => ({ folder, name })),
  );
  for (const { folder, name } of copies) {
    const run = new RegExp(`^${COPY}(\\d+)-\\w{6}$`).exec(name)?.[1];
    if (run === undefined || existsSync(`/proc/${run}`)) continue;
    const copy = join(folder, name);
    const found = lstatSync(copy, { throwIfNoEntry: false });
    if (found?.isDirectory() !== true || found.uid !== process.getuid?.()) continue;
    if (!isMounted(name)) remove(copy);
  }
}

/**
 * A folder for one session with what signs it in and nothing else. The
 * token that renews a login is left out: renewed here, the login of the
 * person would end. It lies outside the place, so it is not kept with it.
 */
export function privateLogin(folder: string): { readonly folder: string; remove(): void } {
  const signIn = readSignIn(folder);
  if (signIn === null) throw new Error("the login of Claude Code cannot be read");
  const { refreshToken: _, ...rest } = signIn;
  removeAtTheEnd();
  const own = mkdtempSync(join(copiesFolder(), `${COPY}${process.pid}-`));
  open.add(own);
  writeFileSync(join(own, TOKENS), JSON.stringify({ claudeAiOauth: rest }), { mode: 0o600 });
  return { folder: own, remove: () => remove(own) };
}

const LONG_ENOUGH = 4;

/** Each name once, the longest first, so that no rest of a name is left. */
export const longestFirst = (names: readonly string[]): string[] =>
  [...new Set(names)].toSorted((a, b) => b.length - a.length);

/** Every value that names the account: its address, its names and its ids. */
export function accountNames(folder: string, home: string = homedir()): string[] {
  const files = [join(folder, ACCOUNT), join(home, ACCOUNT)].filter((file) => existsSync(file));
  const names = files.flatMap((file) => {
    const { oauthAccount, userID } = JSON.parse(readFileSync(file, "utf8")) as {
      readonly oauthAccount?: Readonly<Record<string, unknown>> | null;
      readonly userID?: unknown;
    };
    const named = Object.entries(oauthAccount ?? {})
      .filter(([key]) => /name|email|uuid/i.test(key))
      .map(([, value]) => value);
    return [...named, userID].filter(
      (value): value is string => typeof value === "string" && value.trim().length >= LONG_ENOUGH,
    );
  });
  return longestFirst(names);
}

export function withoutNames(text: string, names: readonly string[]): string {
  return names.reduce((rest, name) => {
    const written = JSON.stringify(name).slice(1, -1);
    return rest.replaceAll(written, "<account>").replaceAll(name, "<account>");
  }, text);
}
