/** A git repository in a temp folder with a remote, a branch and one commit, for tests of recorded checkouts. */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";

export const FIXTURE_REMOTE = "https://user:secret-token@forge.example/owner-name/app-one.git";
export const FIXTURE_BRANCH = "feat/unreleased-idea";

/** What no record may hold: the branch name, the host, the owner and the credential above. */
export const FIXTURE_PRIVATE_PARTS = Object.freeze([
  FIXTURE_BRANCH,
  "unreleased",
  "forge.example",
  "owner-name",
  "secret-token",
]);

const IDENTITY = ["-c", "user.name=A", "-c", "user.email=a@example.org"];

/**
 * An empty settings file, in the one spelling git knows on every platform: git for Windows takes
 * `/dev/null`, and refuses the device path `os.devNull` gives there.
 */
export const NO_SETTINGS = "/dev/null";

/** Neither the settings of the person who runs the tests nor a repository a git hook names. */
function fixtureEnv(): NodeJS.ProcessEnv {
  const own = Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"));
  return { ...Object.fromEntries(own), GIT_CONFIG_GLOBAL: NO_SETTINGS, GIT_CONFIG_NOSYSTEM: "1" };
}

export function git(dir: string, ...args: ReadonlyArray<string>): string {
  return execFileSync("git", ["-C", dir, ...IDENTITY, ...args], {
    encoding: "utf8",
    // What git says of a failure is in the error the test shows.
    stdio: ["ignore", "pipe", "pipe"],
    env: fixtureEnv(),
  }).trim();
}

/** An empty commit with `subject`; returns its full id. */
export function commit(dir: string, subject: string): string {
  git(dir, "commit", "--allow-empty", "-q", "-m", subject);
  return git(dir, "rev-parse", "HEAD");
}

export function checkout(
  dir: string,
  remote: string | null = FIXTURE_REMOTE,
  branch: string = FIXTURE_BRANCH,
): string {
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", branch);
  if (remote !== null) git(dir, "remote", "add", "origin", remote);
  commit(dir, "first");
  return dir;
}
