/**
 * A stand-in for the model checker that starts a server and does not end
 * it: the server inherits the output streams and ignores the termination
 * signal. It writes the server's process id to the file in the first
 * argument. With `exits` as the second argument it then ends by itself.
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

const [, , pidFile, mode] = process.argv;
const server = spawn(
  process.execPath,
  ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
  { stdio: ["ignore", "inherit", "inherit"] },
);
writeFileSync(pidFile!, String(server.pid));
console.log("checker started");
if (mode === "exits") process.exit(0);
setInterval(() => {}, 1000);
