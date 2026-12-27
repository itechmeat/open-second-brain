/**
 * `o2b brain settings get|set|unset|list`: the operator's front door to
 * the shared brain settings (`../../../core/brain/policy/settings-write.ts`).
 * A write from here carries human authority. On a store-only machine,
 * with or without a vault, it is a `setting-set` / `setting-unset` record
 * in the store; on an unswitched machine it edits `_brain.yaml`.
 *
 * A setting that names a command is none of the brain: `set` writes the
 * command the owner typed into this machine's own configuration, the only
 * place it counts from, and never reads what the brain names.
 */

import { SETTING_DREAM_AUTO } from "../../../core/store/constants.ts";
import { machinePlace } from "../../../core/config.ts";
import type {
  BrainSettingView,
  BrainSettingWrite,
  PolicyGroupsOf,
} from "../../../core/brain/policy/index.ts";
import { permissionWarningSinkFor } from "../../../core/runtime/permission-warnings.ts";
import { brainVerbContext, parse, resolveBrainAgent, usageError } from "../helpers.ts";
import { fail, ok, okJson } from "../../output.ts";

const SUBCOMMANDS = new Set(["get", "set", "unset", "list"]);

function show(value: unknown): string {
  return JSON.stringify(value);
}

function viewLine(view: BrainSettingView): string {
  if (!view.set) {
    const fallback = view.default !== undefined ? `; default ${show(view.default)}` : "";
    return `${view.name} is not set${fallback}`;
  }
  const authority = view.authority !== undefined ? `, ${view.authority}` : "";
  const seeded = view.seeded === true ? ", seeded" : "";
  const record = view.record !== undefined ? ` record ${view.record}` : "";
  const where = view.source === "store" ? `store${authority}${seeded}${record}` : "settings file";
  return `${view.name} = ${show(view.value)} (${where})`;
}

function writeLine(verb: "set" | "unset", result: BrainSettingWrite): string {
  if (!result.changed) {
    return verb === "set"
      ? `${result.name} already ${show(result.value)}`
      : `${result.name} is not set`;
  }
  const record = result.record !== undefined ? ` (record ${result.record})` : "";
  return verb === "set"
    ? `${result.name}: ${show(result.previous)} -> ${show(result.value)}${record}`
    : `${result.name}: unset, the default applies${record}`;
}

/**
 * What the write of the setting `name` calls when it set or unset `dream.auto`:
 * only that key clears this machine's remembered owner check, so only for it
 * the dream module is loaded, before the write. The writer calls it for no
 * other key. A name it does not take is the writer's to refuse, in its words.
 */
async function forgetOwnerCheckFor(
  { resolveSettingName }: Pick<PolicyGroupsOf<"settings">, "resolveSettingName">,
  name: string,
  config: string,
): Promise<() => void> {
  let key: string | null = null;
  try {
    key = resolveSettingName(name).key;
  } catch {
    // Refused by the writer below.
  }
  if (key !== SETTING_DREAM_AUTO) {
    return () => {
      throw new Error(`the write of ${name} never clears the remembered owner check`);
    };
  }
  const { openDream } = await import("../../../core/dream/index.ts");
  const { forgetDreamOwnerCheck } = await openDream().forget();
  return () => forgetDreamOwnerCheck(machinePlace(config));
}

/**
 * Name the command of the setting `name` on this machine, as the line
 * `configKey` of its configuration. The words are taken as typed. A line
 * that is there stays: it runs already, and whoever wants another edits it.
 */
async function setCommandHere(
  name: string,
  configKey: string,
  typed: string,
  configPath: string,
  json: boolean,
): Promise<number> {
  const command = typed.trim();
  if (command === "") return fail(`settings set failed: ${name} takes a command, not a blank text`);
  const { openPolicy } = await import("../../../core/brain/policy/index.ts");
  const policy = openPolicy({ vault: null, configPath });
  let path = configPath;
  let changed = false;
  try {
    const { commandsOfMachine } = await policy.settingReads();
    const lineHere = () =>
      commandsOfMachine(configPath).findLast((line) => line.setting.name === name);
    let last = lineHere();
    if (last === undefined) {
      const { addMachineConfigLine } = await import("../../store-migration-host.ts");
      const line = `${configKey}: ${JSON.stringify(command)}`;
      ({ path, added: changed } = await addMachineConfigLine(line, configPath));
      // Another writer set the key since the first look: the answer is about its line.
      if (!changed) last = lineHere();
    }
    if (!changed && last?.command !== command) {
      const where = last === undefined ? "a line" : `line ${last.line}`;
      return fail(
        `settings set failed: ${where} of this machine's configuration sets ${configKey} ` +
          `already, and nothing was written; edit or delete that line in ${configPath}`,
      );
    }
  } finally {
    policy.close();
  }
  if (json) okJson({ name, config_key: configKey, path, changed });
  else if (changed)
    ok(`${name}: this machine runs the command you typed (${configKey} in ${path})`);
  else ok(`${name}: this machine names that command already (${configKey} in ${path})`);
  return 0;
}

export async function cmdBrainSettings(argv: string[]): Promise<number> {
  const sub = argv[0];
  if (sub === undefined || !SUBCOMMANDS.has(sub)) {
    return usageError(
      "brain settings requires one of get, set, unset, list; see `o2b brain settings --help`",
    );
  }
  const { flags, positional } = parse(argv.slice(1), {
    vault: { type: "string" },
    agent: { type: "string" },
    json: { type: "boolean" },
  });
  const context = brainVerbContext(flags, { vault: "optional" });
  const read = { vault: context.vault, configPath: context.config };
  const json = Boolean(flags["json"]);

  const arity = { get: 1, set: 2, unset: 1, list: 0 }[sub as "get" | "set" | "unset" | "list"];
  if (positional.length !== arity) {
    const shape = { get: "<name>", set: '<name> "<value>"', unset: "<name>", list: "" }[
      sub as "get" | "set" | "unset" | "list"
    ];
    // More words than two are most often one value whose quotes were left out.
    const quotes =
      sub === "set" && positional.length > 2
        ? "; a value with spaces is one text in double quotes"
        : "";
    return usageError(`usage: o2b brain settings ${sub} ${shape}`.trimEnd() + quotes);
  }

  const { openPolicy } = await import("../../../core/brain/policy/index.ts");
  const policy = openPolicy({
    ...read,
    warn: permissionWarningSinkFor(read.vault, read.configPath),
  });
  let errorClass: (new (...args: never[]) => Error) | undefined;
  try {
    const settings = await policy.settings();
    errorClass = settings.BrainSettingError;
    if (sub === "list") {
      const listed = settings.listBrainSettings();
      if (json) {
        okJson(listed);
        return 0;
      }
      if (listed.settings.length === 0) ok("no shared brain setting is set; the defaults apply");
      for (const view of listed.settings) ok(viewLine(view));
      return 0;
    }
    if (sub === "get") {
      const view = settings.getBrainSetting(positional[0]!);
      if (json) {
        okJson({ ...view });
        return 0;
      }
      ok(viewLine(view));
      return 0;
    }
    const name = positional[0]!;
    const value = sub === "set" ? settings.parseSettingValue(positional[1]!) : undefined;
    const write = {
      authority: "human" as const,
      agent: resolveBrainAgent(flags, context.config),
      forgetDreamOwnerCheck: await forgetOwnerCheckFor(settings, name, context.config),
    };
    const result =
      sub === "set"
        ? settings.setBrainSetting(write, name, value)
        : settings.unsetBrainSetting(write, name);
    if (json) {
      okJson({ ...result });
      return 0;
    }
    ok(writeLine(sub as "set" | "unset", result));
    return 0;
  } catch (err) {
    if (errorClass !== undefined && err instanceof errorClass) {
      const { code, configKey } = err as { code?: string; configKey?: string };
      if (code === "machine_command" && sub === "set" && configKey !== undefined) {
        const name = positional[0]!.trim().replace(/^brain\./, "");
        try {
          return await setCommandHere(name, configKey, positional[1]!, context.config, json);
        } catch (exc) {
          return fail(`settings set failed: ${exc instanceof Error ? exc.message : String(exc)}`);
        }
      }
      return code === "invalid_setting_value" ||
        code === "private_setting_value" ||
        code === "no_settings_file"
        ? fail(`settings ${sub} failed: ${err.message}`)
        : usageError(err.message);
    }
    // A store write failure's message carries its reason and remedy.
    return fail(`settings ${sub} failed: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    policy.close();
  }
}
