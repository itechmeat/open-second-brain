/**
 * The one-line answer of a control request is decoded as a whole: a socket
 * hands it over in pieces of any length, and a piece may end inside a
 * character of a path or a name.
 */
import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";

import { sharedControlRequest } from "../../../src/core/serving/index.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

const mkTemp = tempDirs();
let server: Server | null = null;

afterEach(async () => {
  const open = server;
  server = null;
  if (open !== null) await new Promise<void>((done) => open.close(() => done()));
});

test("an answer cut inside a character arrives whole", async () => {
  // Characters of two, three and four bytes.
  const answer = { socket: "a\u00e9\u20ac\u{1f600}z" };
  const path = join(mkTemp("o2b-ctl-"), "s");
  let listensOn = path;
  if (process.platform === "win32") {
    listensOn = `\\\\.\\pipe\\o2b-${String(process.pid).padStart(32, "0")}`;
    writeFileSync(path, `${listensOn}\n${"0".repeat(32)}\n`);
  }
  const listening = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.once("data", () => {
      void (async () => {
        for (const byte of Buffer.from(`${JSON.stringify(answer)}\n`, "utf8")) {
          // Each byte is on its way before the next one is written.
          // oxlint-disable-next-line no-await-in-loop
          await new Promise<void>((sent) => socket.write(Uint8Array.of(byte), () => sent()));
          // oxlint-disable-next-line no-await-in-loop
          await Bun.sleep(5);
        }
        socket.end();
      })();
    });
  });
  server = listening;
  await new Promise<void>((ready) => listening.listen(listensOn, ready));
  expect(await sharedControlRequest(path, { o2b_control: "status" })).toEqual(answer);
});
