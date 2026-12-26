/**
 * Runs what an order file asks for: `{cmd, cwd, env, log, done}`. The output
 * goes to `log`, and the exit code to `done`, which appears complete. The
 * service that starts this program passes neither an environment nor handles.
 *
 *   bun forwarder-windows-ordered-run.ts <order.json>
 */

import { closeSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import type { Order } from "./forwarder-windows-outside.ts";

const order = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Order;
const log = openSync(order.log, "a");
const ran = Bun.spawnSync({
  cmd: [...order.cmd],
  cwd: order.cwd,
  env: order.env,
  stdio: ["ignore", log, log],
});
closeSync(log);
writeFileSync(`${order.done}.new`, String(ran.exitCode ?? ran.signalCode));
renameSync(`${order.done}.new`, order.done);
