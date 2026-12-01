/**
 * The systemd unit's quoting (systemd.syntax(7) "Quoting", systemd.service(5)
 * "Command lines", systemd.exec(5) `Environment=`, systemd.unit(5)
 * "Specifiers"): inside double quotes a backslash and a double quote are
 * escaped; `%` is doubled everywhere, since both settings expand
 * specifiers; `$` is doubled in `ExecStart=`, which expands variables, and
 * kept in `Environment=`, where it has no special meaning.
 */
import { describe, expect, test } from "bun:test";

import { renderPulseWatchSystemdUnit } from "../../../src/cli/install/pulse-watch-unit.ts";

const CASES: ReadonlyArray<readonly [string, string, string]> = [
  // [path, as ExecStart writes it, as Environment= writes it]
  ["/opt/o2b dir/o2b", "/opt/o2b dir/o2b", "/opt/o2b dir/o2b"],
  ['/opt/o2b"q/o2b', '/opt/o2b\\"q/o2b', '/opt/o2b\\"q/o2b'],
  ["/opt/o2b\\b/o2b", "/opt/o2b\\\\b/o2b", "/opt/o2b\\\\b/o2b"],
  ["/opt/o2b$HOME/o2b", "/opt/o2b$$HOME/o2b", "/opt/o2b$HOME/o2b"],
  ["/opt/o2b%h/o2b", "/opt/o2b%%h/o2b", "/opt/o2b%%h/o2b"],
];

describe("the systemd unit quotes by systemd's rules", () => {
  for (const [path, exec, env] of CASES) {
    test(`a path holding ${JSON.stringify(path)}`, () => {
      const unit = renderPulseWatchSystemdUnit({
        command: path,
        configPath: path,
        runtimeDir: null,
        environment: {},
      });
      expect(unit).toContain(`ExecStart="${exec}" brain pulse watch\n`);
      expect(unit).toContain(`Environment="OPEN_SECOND_BRAIN_CONFIG=${env}"\n`);
    });
  }
});
