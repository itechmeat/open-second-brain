/**
 * Stands in front of the build's hook launcher and keeps what each hook
 * was given and what it answered. The build itself is not touched: the
 * recorder is mounted over the launcher in the place alone.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { MAIN, type DeliveryFact } from "../facts.ts";
import { deliveredText } from "../hooks.ts";
import { BUILD, OWN, TOOLS } from "../isolation.ts";
import { LOGS, type Mount, type Place } from "../place.ts";

const LAUNCHER = "scripts/o2b-hook";
const RECORDS = `${LOGS}/hooks`;

const script = (folder: string): string => `#!/bin/bash
at="${folder}/\${EPOCHREALTIME/[.,]/}-$$"
cat > "$at.in"
printf '%s' "$1" > "$at.name"
${TOOLS}/o2b-hook "$@" < "$at.in" > "$at.part"
code=$?
mv "$at.part" "$at.out"
cat "$at.out"
exit $code
`;

/** Puts the recorder into `place` and returns the mounts that bring it before the launcher. */
export function recordHooks(place: Place): Mount[] {
  mkdirSync(join(place.outside, RECORDS), { recursive: true });
  const recorder = join(place.outside, OWN, "recorder");
  writeFileSync(recorder, script(`${place.home}/${RECORDS}`), { mode: 0o755 });
  return [
    { from: join(place.source, LAUNCHER), to: `${TOOLS}/o2b-hook`, write: false },
    { from: recorder, to: `${BUILD}/${LAUNCHER}`, write: false },
  ];
}

interface Payload {
  readonly hook_event_name?: string;
  readonly source?: string;
  readonly agent_id?: string;
}

/** Every text a hook of the session handed over, in the order the hooks began. */
export function readDeliveries(place: Place): DeliveryFact[] {
  const folder = join(place.outside, RECORDS);
  const read = (name: string): string => readFileSync(join(folder, name), "utf8");
  const files = existsSync(folder) ? readdirSync(folder).toSorted() : [];
  return files.flatMap((file) => {
    if (!file.endsWith(".out")) return [];
    const name = file.slice(0, -".out".length);
    const text = deliveredText(read(file));
    if (text === "") return [];
    const payload = JSON.parse(read(`${name}.in`)) as Payload;
    return [
      {
        event: payload.hook_event_name ?? "",
        hook: read(`${name}.name`),
        source: payload.source ?? null,
        to: payload.agent_id ?? MAIN,
        text,
      },
    ];
  });
}
