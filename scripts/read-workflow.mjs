import { existsSync, readFileSync } from "node:fs";

// This distribution retains upstream automation as inactive source files.
export function readWorkflow(name) {
  const active = new URL("../.github/workflows/", import.meta.url);
  const directory = existsSync(active) ? active : new URL("../.github/upstream-workflows/", import.meta.url);
  return readFileSync(new URL(name, directory), "utf8");
}
