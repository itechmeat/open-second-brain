/**
 * Preload for a process whose working folder is removed: before it has asked
 * for that folder (`GONE_FOLDER=early`), or while it runs (`GONE_FOLDER=late`).
 */
import { rmSync } from "node:fs";

const folder = process.env["GONE_FOLDER_PATH"]!;
if (process.env["GONE_FOLDER"] === "late") process.cwd();
rmSync(folder, { recursive: true });
