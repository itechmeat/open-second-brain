/**
 * What the live capture takes for the person's words (`session-lifecycle.ts`):
 * a prompt, the turns of an interrupted session and those of the handoff note
 * are read without what the host wrote into them. The capture boundary judges
 * the text as it was received, before anything is taken out of it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

import type { StoreEnv } from "../store/fixtures/store-env.ts";
import { capture, MACHINES, signals, transcript } from "./fixtures/event-capture.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

const marker = (topic: string): string =>
  `@o2b feedback positive topic=${topic} principle="Use ${topic}"`;
const TYPED = `${marker("tabs")}\nsee https://typed.example/guide`;
const REMINDER = `<system-reminder>\n${marker("spaces")}\nsee https://host.example/guide\n</system-reminder>`;
const TYPED_ONLY = ["fact-url https://typed.example/guide active", "tabs Use tabs active"];

const prompt = (text: string) => ({
  hook_event_name: "UserPromptSubmit",
  session_id: "s",
  prompt: text,
});

for (const [machine, make] of Object.entries(MACHINES)) {
  describe(`the person's words on a ${machine} machine`, () => {
    test("a live prompt is mined without the blocks of the host", async () => {
      const e = (env = make());
      await capture(e, prompt(`${TYPED}\n${REMINDER}`));
      expect(signals(e)).toEqual(TYPED_ONLY);
    });

    test("a prompt that is the host's alone gives nothing", async () => {
      const e = (env = make());
      await capture(e, prompt(REMINDER));
      expect(signals(e)).toEqual([]);
    });

    test("the turns of an interrupted session are mined the same way", async () => {
      const e = (env = make());
      const path = transcript(e, "s", [`${TYPED}\n${REMINDER}`, REMINDER]);
      const end = { hook_event_name: "SessionEnd", session_id: "s", interrupted: true };
      const result = await capture(e, { ...end, transcript_path: path });
      expect(result.transcript_consumed).toBe(true);
      expect(signals(e)).toEqual(TYPED_ONLY);
    });

    test("the boundary judges a message as it was received", async () => {
      const e = (env = make());
      appendFileSync(e.configPath, 'sessions_ignore_message_patterns: "host.example"\n');
      const live = await capture(e, prompt(`${TYPED}\n${REMINDER}`));
      const path = transcript(e, "s", [`${TYPED}\n${REMINDER}`]);
      const end = { hook_event_name: "SessionEnd", session_id: "s", interrupted: true };
      const late = await capture(e, { ...end, transcript_path: path });
      expect([live.suppressed_messages, late.suppressed_messages]).toEqual([1, 1]);
      expect(signals(e)).toEqual([]);
    });
  });
}

test("the handoff note quotes the person and counts every turn", async () => {
  const e = (env = MACHINES.vault());
  appendFileSync(e.configPath, 'session_handoff: "true"\n');
  const path = transcript(e, "s", [
    `${REMINDER}\nStart with the parser.`,
    `<task-notification>\nTODO: write the host report\n</task-notification>`,
    `Ship the parser.\nTODO: update the guide\n${REMINDER}`,
  ]);
  const call = {
    sessionId: "s",
    entrypoint: "cli",
    type: "assistant",
    uuid: "a-1",
    parentUuid: "u-2",
    timestamp: "2026-10-14T10:00:01Z",
    message: {
      role: "assistant",
      content: [
        { type: "text", text: "Done." },
        { type: "tool_use", id: "t1", name: "Write", input: { file_path: "src/parser.ts" } },
      ],
    },
  };
  writeFileSync(path, `${readFileSync(path, "utf8")}${JSON.stringify(call)}\n`);
  const end = { hook_event_name: "SessionEnd", session_id: "s", transcript_path: path };
  const { handoff_path } = await capture(e, end);
  const note = readFileSync(handoff_path!, "utf8");
  expect(note).toContain("4 turn(s)");
  expect(note).toContain("## Request\n\nStart with the parser.");
  expect(note).toContain("update the guide");
  expect(note).toContain("src/parser.ts");
  expect(note).not.toContain("host.example");
  expect(note).not.toContain("host report");
});
