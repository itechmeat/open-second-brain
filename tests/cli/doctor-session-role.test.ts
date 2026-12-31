/**
 * The `session_role` line of `o2b doctor`: whoever starts an agent session
 * for another one learns there which variable declares it and what it changes.
 */
import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const ROLE_ENV = "OPEN_SECOND_BRAIN_SESSION_ROLE";

interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly message: string;
}

async function sessionRole(env: Record<string, string>): Promise<Check | undefined> {
  const vault = mkTemp("o2b-doctor-role-");
  mkdirSync(join(vault, "Brain"));
  const config = join(vault, "config.yaml");
  const run = await runCli(["doctor", "--vault", vault, "--json"], {
    env: { OPEN_SECOND_BRAIN_CONFIG: config, ...env },
  });
  const { checks } = JSON.parse(run.stdout) as { checks: Check[] };
  return checks.find((check) => check.name === "session_role");
}

test("it names the variable, what it changes and who reads the report", async () => {
  const check = await sessionRole({});
  expect(check?.ok).toBe(true);
  expect(check?.message).toContain(`${ROLE_ENV}=child`);
  expect(check?.message).toContain("rules");
  expect(check?.message).toContain("report");
  expect(check?.message).toContain("this shell declares none");
});

test("it says what this shell declares, and that another value declares nothing", async () => {
  expect((await sessionRole({ [ROLE_ENV]: "child" }))?.message).toContain(
    "this shell declares a child session",
  );
  const other = await sessionRole({ [ROLE_ENV]: "Child" });
  expect(other?.ok).toBe(true);
  expect(other?.message).toContain('this shell sets it to "Child", which declares nothing');
});
