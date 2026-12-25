/**
 * Preload of the settings test: every read of a named environment
 * variable by the code of this process is appended to the file
 * `RECORD_ENV_TO` names, one name per line.
 *
 * A copy of the whole environment (`{ ...process.env }`, made for a child
 * process) reads each name too and is no read of a setting: a spread asks
 * for the key's descriptor right before its value, and such a read is left
 * out. `Bun.env` cannot be replaced; the test holds that the sources do
 * not use it.
 */
import { appendFileSync } from "node:fs";

const target = process.env["RECORD_ENV_TO"];
if (target === undefined) throw new Error("RECORD_ENV_TO is not set");

const seen = new Set<string>();
let described: string | symbol | null = null;

function note(key: string | symbol): void {
  if (typeof key !== "string" || seen.has(key)) return;
  seen.add(key);
  appendFileSync(target!, `${key}\n`);
}

process.env = new Proxy(process.env, {
  get(env, key) {
    if (described !== key) note(key);
    described = null;
    return Reflect.get(env, key);
  },
  has(env, key) {
    described = null;
    note(key);
    return Reflect.has(env, key);
  },
  getOwnPropertyDescriptor(env, key) {
    described = key;
    return Reflect.getOwnPropertyDescriptor(env, key);
  },
});
