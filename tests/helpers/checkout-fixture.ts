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

export function git(dir: string, ...args: ReadonlyArray<string>): string {
  return execFileSync(
    "git",
    ["-C", dir, "-c", "user.name=A", "-c", "user.email=a@example.org", ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  ).trim();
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
