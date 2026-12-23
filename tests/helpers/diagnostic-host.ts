/** The host record a pass or a repair of the doctor takes, as every command and tool loads it. */
import { loadDiagnosticHost } from "../../src/core/serving/index.ts";

export const diagnosticHost = await loadDiagnosticHost();
