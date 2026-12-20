/**
 * The host invocation of a custody run (`core/brain/secrets`).
 *
 * The custody module starts no process: it hands the exact argument
 * vector its allowlist matched, and the one value it resolved, to the
 * operation bound here. The child's environment is a minimal safe
 * baseline, never the full parent environment: inheriting it would hand
 * an allowlisted command every credential the process happens to carry
 * and echo them back through captured output, where the redactor only
 * guarantees the requested secret literal. The child gets just enough to
 * execute (binary resolution, temp dirs, locale) plus exactly one extra
 * variable, the secret. No shell: the vector is passed as given.
 *
 * The caller's working folder is captured through the connection context
 * when the operation is bound, and only that: the folder of the session
 * in the shared process, the process's own folder elsewhere. The
 * environment the baseline names are read from is the caller's
 * environment as the connection view presents it.
 */

import { callerSpawnCwd } from "./connection-context.ts";
import type { SecretInvocation } from "../brain/secrets/index.ts";

/**
 * Baseline variables the child receives. Deliberately minimal; the
 * injected variable is the only name added.
 */
export const SAFE_BASE_ENV = [
  "PATH",
  "HOME",
  "SHELL",
  "USER",
  "LANG",
  "LC_ALL",
  "TZ",
  "TMPDIR",
  "TEMP",
  "TMP",
] as const;

/** The child's environment: the baseline names that are set, plus the one injection. */
export function secretChildEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  injection: Readonly<{ name: string; value: string }>,
): Record<string, string> {
  const childEnv: Record<string, string> = {};
  for (const key of SAFE_BASE_ENV) {
    const value = env[key];
    if (value !== undefined) childEnv[key] = value;
  }
  childEnv[injection.name] = injection.value;
  return childEnv;
}

/**
 * The production invocation, bound to the caller of the work running
 * now: the caller's folder is read once, here, and the operation runs
 * every request in it.
 */
export function bindSecretInvocation(): SecretInvocation {
  const { cwd } = callerSpawnCwd();
  return (request) => invokeSecretCommand(request, { cwd });
}

/** Run one request in the given folder (`undefined` inherits), with the minimal environment. */
export async function invokeSecretCommand(
  request: {
    readonly argv: ReadonlyArray<string>;
    readonly injection: Readonly<{ name: string; value: string }>;
  },
  spawn: Readonly<{ readonly cwd?: string }>,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const proc = Bun.spawn([...request.argv], {
    env: secretChildEnvironment(process.env, request.injection),
    ...(spawn.cwd !== undefined ? { cwd: spawn.cwd } : {}),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
}
