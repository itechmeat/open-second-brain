/**
 * One process of the secret custody conformance (`verification/secret-custody/mapping.md`,
 * "Conformance"). The parent drives it one command at a time over JSON lines on
 * standard input and output; every call to the module goes through its door
 * `src/core/brain/secrets/index.ts`. One process stands for one caller of the
 * model, so the keys it holds are that caller's held keys, and a crash of the
 * model ends every process.
 */
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

import * as door from "../../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";

const PROTECT = restrictToOwner;
const NAME = "canary";
const TOKEN_NAME = "mcp_token_canary";
const TOKEN_AGENT = "tester";
const VAULTS = ["v1", "v2"] as const;

interface Context {
  readonly vaults: Readonly<Record<string, string>>;
  readonly configPath: string;
  readonly passphrase: string;
}

let context: Context | null = null;

const audit = () => ({ agent: "tester", now: new Date() });

function vaultOf(ctx: Context, name: string): string {
  const path = ctx.vaults[name];
  if (path === undefined) throw new Error(`unknown vault ${name}`);
  return path;
}

function auditActions(vault: string): string[] {
  const dir = join(vault, "Brain", "log", "secret-custody");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .toSorted()
    .flatMap((file) =>
      readFileSync(join(dir, file), "utf8")
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => (JSON.parse(line) as { action: string }).action),
    );
}

/** The facts of both vaults as this process reads them through the door. */
function observed(ctx: Context) {
  const vaults: Record<string, unknown> = {};
  for (const name of VAULTS) {
    const vault = vaultOf(ctx, name);
    const kp = door.keyPath(vault, PROTECT);
    const wrapped = existsSync(kp) && door.isEnvelopeBytes(readFileSync(kp));
    const metas = door.listSecrets(vault, PROTECT);
    const entry = metas.find((meta) => meta.name === NAME);
    const records = door.listAgentTokensAt(door.tokenStorePath(vault, PROTECT), PROTECT);
    const token = records.find((record) => record.name === TOKEN_NAME);
    vaults[name] = {
      keyForm: wrapped ? "wrapped" : "raw",
      held: wrapped && !door.storeLockedForThisProcess(vault, PROTECT),
      names: metas.map((meta) => meta.name).toSorted(),
      entry: entry !== undefined,
      allow: entry?.allow ?? null,
      lastUsed: entry?.last_used_at ?? null,
      audit: auditActions(vault),
      token:
        token === undefined
          ? null
          : {
              status: token.status,
              prefix: token.token_prefix,
              rotated: token.rotated_from_hash !== undefined,
              access: token.access ?? null,
              expiresAt: token.expires_at ?? null,
            },
    };
  }
  return vaults;
}

let allowPattern = "tool echo";

function store(ctx: Context, vaultName: string, name: string, value: string): void {
  door.setSecret(
    vaultOf(ctx, vaultName),
    {
      name,
      value,
      envVar: "CUSTODY_KEY",
      allow: [allowPattern],
      agent: "tester",
      now: new Date(),
    },
    PROTECT,
  );
}

/** What the child writes for a raw kind: a clean line, the literal value or its base64 form. */
function streamOf(raw: string, value: string): string {
  if (raw === "literal") return `safe ${value}\n`;
  if (raw === "transformed") return `safe ${Buffer.from(value).toString("base64")}\n`;
  return "safe line\n";
}

async function invoke(ctx: Context, vaultName: string, argv: string[], raw: string) {
  const calls: Array<{ argv: string[]; value: string }> = [];
  try {
    const result = await door.runWithSecret(vaultOf(ctx, vaultName), NAME, argv, {
      agent: "tester",
      now: new Date(),
      protectToOwner: PROTECT,
      invoke: (request) => {
        calls.push({ argv: [...request.argv], value: request.injection.value });
        const text = streamOf(raw, request.injection.value);
        return Promise.resolve({ stdout: text, stderr: text, exitCode: 0 });
      },
    });
    return { calls, result, refusal: null };
  } catch (error) {
    const refusal =
      error instanceof door.SecretExecDeniedError
        ? "denied"
        : error instanceof door.SecretStoreLockedError
          ? "locked"
          : error instanceof Error && /unknown secret/.test(error.message)
            ? "unknown"
            : error instanceof Error && /a command is required/.test(error.message)
              ? "usage"
              : null;
    if (refusal === null) throw error;
    return { calls, result: null, refusal };
  }
}

/**
 * Run `act` while this process's clock stands at `nowMs`: the module stamps
 * a rotation with the clock of the process that rotates, and the model says
 * when that is.
 */
function atClock<T>(nowMs: number, act: () => T): T {
  const real = Date.now;
  Date.now = () => nowMs;
  try {
    return act();
  } finally {
    Date.now = real;
  }
}

/** A change of the stored record by another program than the module: any member, any value. */
function editRecord(vault: string, member: string, value: unknown): void {
  const path = door.tokenStorePath(vault, PROTECT);
  const map = JSON.parse(readFileSync(path, "utf8")) as {
    tokens: Record<string, Record<string, unknown>>;
  };
  map.tokens[TOKEN_NAME]![member] = value;
  writeFileSync(`${path}.edited`, JSON.stringify(map), { mode: 0o600 });
  renameSync(`${path}.edited`, path);
}

async function handle(command: Record<string, unknown>): Promise<Record<string, unknown>> {
  const cmd = String(command["cmd"]);
  if (cmd === "attach" || cmd === "setup") {
    const ctx: Context = {
      vaults: command["vaults"] as Record<string, string>,
      configPath: String(command["configPath"]),
      passphrase: String(command["passphrase"]),
    };
    context = ctx;
    allowPattern = String(command["allow"] ?? "tool echo");
    if (cmd === "attach") return { observation: observed(ctx) };
    const values = command["values"] as Record<string, string>;
    const initial = String(command["initial"]);
    const tokens: Record<string, string> = {};
    for (const name of VAULTS) {
      const vault = vaultOf(ctx, name);
      store(ctx, name, NAME, values[name]!);
      tokens[name] = door.mintAgentToken(
        vault,
        TOKEN_NAME,
        TOKEN_AGENT,
        ctx.configPath,
        PROTECT,
      ).tokenMaterial;
      if (name === "v1" && initial === "missing-name") {
        door.removeSecret(vault, NAME, audit(), PROTECT);
      }
      if (name === "v1" && initial === "wrapped") {
        door.unlockSecretKeyfile(vault, ctx.passphrase, audit(), PROTECT);
        door.lockSecretKeyfile(vault, audit(), PROTECT);
      }
    }
    return { tokens, observation: observed(ctx) };
  }
  if (context === null) throw new Error("the door worker is not set up");
  const ctx = context;
  const vaultName = String(command["vault"] ?? "");
  switch (cmd) {
    case "observe":
      return { observation: observed(ctx) };
    case "save":
      store(ctx, vaultName, String(command["name"] ?? NAME), String(command["value"]));
      return { observation: observed(ctx) };
    case "wrap": {
      // The code wraps on the first unlock and holds the key; the model's wrap
      // publishes the wrapped keyfile without holding it, so the key is locked again.
      const vault = vaultOf(ctx, vaultName);
      door.unlockSecretKeyfile(vault, ctx.passphrase, audit(), PROTECT);
      door.lockSecretKeyfile(vault, audit(), PROTECT);
      return { observation: observed(ctx) };
    }
    case "unlock":
      door.unlockSecretKeyfile(vaultOf(ctx, vaultName), ctx.passphrase, audit(), PROTECT);
      return { observation: observed(ctx) };
    case "lock":
      door.lockSecretKeyfile(vaultOf(ctx, vaultName), audit(), PROTECT);
      return { observation: observed(ctx) };
    case "invoke": {
      const before = observed(ctx);
      const outcome = await invoke(
        ctx,
        vaultName,
        command["argv"] as string[],
        String(command["raw"]),
      );
      return { before, outcome, observation: observed(ctx) };
    }
    case "rotate": {
      const rotated = atClock(Number(command["nowMs"]), () =>
        door.rotateAgentToken(vaultOf(ctx, vaultName), TOKEN_NAME, ctx.configPath, PROTECT),
      );
      return { material: rotated.tokenMaterial, observation: observed(ctx) };
    }
    case "revoke":
      door.revokeAgentToken(vaultOf(ctx, vaultName), TOKEN_NAME, ctx.configPath, PROTECT);
      return { observation: observed(ctx) };
    case "limit":
      door.limitAgentToken(
        vaultOf(ctx, vaultName),
        TOKEN_NAME,
        {
          access: command["access"] as "read" | "write",
          expiresAt: command["expiresAt"] as string | null,
        },
        ctx.configPath,
        PROTECT,
      );
      return { observation: observed(ctx) };
    case "edit":
      editRecord(vaultOf(ctx, vaultName), String(command["member"]), command["value"]);
      return { observation: observed(ctx) };
    case "auth": {
      const vault = vaultOf(ctx, vaultName);
      const nowMs = Number(command["nowMs"]);
      const grant = door.resolveAgentForTokenAt(
        door.tokenStorePath(vault, PROTECT),
        String(command["presented"]),
        PROTECT,
        () => nowMs,
      );
      return { grant, observation: observed(ctx) };
    }
    default:
      throw new Error(`unknown command ${cmd}`);
  }
}

const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  if (line.trim() === "") continue;
  const request = JSON.parse(line) as Record<string, unknown>;
  const id = request["id"];
  try {
    process.stdout.write(`${JSON.stringify({ id, ...(await handle(request)) })}\n`);
  } catch (error) {
    process.stdout.write(
      `${JSON.stringify({
        id,
        error: {
          name: error instanceof Error ? error.name : "Error",
          message: error instanceof Error ? error.message : String(error),
        },
      })}\n`,
    );
  }
}
